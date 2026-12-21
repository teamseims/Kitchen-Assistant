# Køkkenassistent

A kitchen assistant for cooking a full menu on an iPad. The app is in Danish.

- **Ingredienser** (left): the ingredients for each dish. Tick the left box when an ingredient is used; it moves to the bottom of its dish. Tick the right circle when it is bought or you have checked that it is at home.
- **Steps** (middle): one tab per dish, with the start time and duration of each step. Tap a step to cross it out. The ⏱ button starts a timer for the step.
- **Right column**: a digital clock, **Alarmer** for your own timers, and **Retter**, which ticks a dish off when all its steps are done and all its ingredients used. Finished dishes move to the bottom.
- **Importér**: recipes from a link, from a Claude chat, or from pasted text.

Open the app: **https://teamseims.github.io/Kitchen-Assistant/**

## Install on the iPad

1. Open the link in Safari.
2. Tap the share icon, then **Føj til hjemmeskærm** (Add to Home Screen).
3. Start the app from the new icon. It opens full screen and works offline once it has loaded. Only import needs the internet.

Hold the iPad in landscape. Portrait works too, with the panes stacked.

## Test run before the big day

1. Open the app from the home screen and tap **Aktivér lyd**. iPadOS only allows sound after a tap, so do this each time you open the app.
2. Tap **⋯** (Indstillinger) and then **Test lyden**, with the volume up.
3. The same page says whether the app can keep the screen on. If it says it cannot, set the iPad's Settings, Skærm og lysstyrke, Autolås to Aldrig for the evening.
4. Import your recipes (below), set the serving time with the **Servering** button at the top, and check the times under **Rediger**.
5. Tick **købt** as you shop.
6. Start a timer on a step and let it ring once.
7. When you are done testing: **⋯**, then **Nulstil brugt og trin**. That clears the used ticks and crossed-out steps and keeps the bought ticks.

## Limits

- Alarms and step reminders only sound while the app is open on the screen. An alarm that runs out while the iPad is locked shows as run out, with the time, when you open the app again.
- The menu is stored in Safari's storage for this site, on this iPad only. Clearing Safari's website data deletes it. Keep a copy with **⋯**, then **Kopiér menuen som backup**, and save the text in Notes. Paste it back under **Importér**, tab **Fra Claude eller tekst**.
- After an app update, the iPad shows the new version the second time the app is opened.

## Importing recipes

Tap **Importér**. Every import shows a preview first. **Tilføj til menuen** adds the dishes, **Erstat menuen** replaces the menu, and the message afterwards has **Fortryd** (undo).

**Fra et link**: paste a link and tap **Hent opskrift**.

- Pages that carry recipe data for search engines are read directly. Tested on Valdemarsro, Arla, Mummum and Madens Verden.
- Pages without that data are read as text (tested on DR Mad). Check the ingredients and steps in the preview.
- Some sites block automated fetching. Copy the recipe text and use the other tab instead.

**Fra Claude eller tekst**:

- From a Claude chat: tap **Kopiér instruktion til Claude**, paste it into the chat together with your recipes or links and the serving time, then paste Claude's answer back and tap **Læs teksten**. Claude plans the start times across the whole menu, which the other import paths can only estimate. The instruction is also in [docs/claude-instruktion.md](docs/claude-instruktion.md).
- Plain recipe text: paste it and tap **Læs teksten**. The app looks for sections such as "Ingredienser" and "Fremgangsmåde".

Durations a recipe does not state are guesses, shown with ~. Change them under **Rediger**.

## Optional: Claude in the import service

Everything above works without this. With it, the import service sends pages without recipe data, and text you paste, to Claude, which returns the dishes with planned start times (the **Lad Claude tolke teksten** button).

1. Create an account at [console.anthropic.com](https://console.anthropic.com) and add credit under Billing. You can set a monthly spend limit there.
2. Create an API key in the Console (Settings, API keys). Copy it; it is shown once.
3. Make an app key: a long random password of at least 30 characters, for example from your password manager. It stops others who find the service address from spending your credit.
4. In the [Supabase dashboard](https://supabase.com/dashboard), open the project **Kitchen Assistant**, then Edge Functions, Secrets, and add:
   - `ANTHROPIC_API_KEY`: the API key from step 2
   - `APP_KEY`: the app key from step 3
   - `IMPORT_MODEL`: the ID of the Claude model to use, from the models overview in Anthropic's documentation
   - optional `IMPORT_EFFORT`: `low` (default), `medium` or `high`. Higher is slower and costs more.
5. On the iPad: **⋯**, then type the app key in **App-nøgle**.
6. The text above the field should say "Claude er klar." If it says the app key is missing or wrong, check `APP_KEY` and what you typed. If it says Claude is not set up, check that all three secrets are saved, wait a minute, and open the page again.

Anthropic charges per use. With the most capable model at low effort, one recipe page costs roughly 5 to 10 US cents and a whole menu in one go roughly 20 to 30 cents. These are estimates; the Console shows the actual use.

## For developers

- No build step: plain HTML, CSS and JavaScript modules. Serve the folder with any static server (`npm run serve`) and open http://localhost:8080.
- Unit tests: `TZ=Europe/Copenhagen npm test`
- Browser test (needs Playwright with Chromium): `node tests/e2e/run.cjs http://127.0.0.1:8080/`
- Import service tests: `deno test --allow-net --allow-env supabase/functions/recipe-import/`
- The import service is a Supabase Edge Function in `supabase/functions/recipe-import`. Deploy it with `supabase functions deploy recipe-import --no-verify-jwt`. Its address is in `js/config.js`.
- `sw.js` caches the app for offline use. Add new files to its list and change `VERSION` when files are added or renamed.

| Path | Contents |
| --- | --- |
| `index.html`, `css/app.css` | Layout |
| `js/app.js` | Screens, events, alarms and import dialogs |
| `js/model.js` | Menu data, timing and saving |
| `js/parse.js` | Import: Claude JSON, schema.org recipes and plain text |
| `js/clock.js`, `js/sound.js` | The LCD clock; sound, speech and keeping the screen on |
| `js/sample.js`, `js/instruction.js`, `js/config.js` | Example menu, the Claude instruction, service address |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline use and the home-screen app |
| `supabase/functions/recipe-import/` | The import service and its tests |
| `tests/` | Unit tests and the browser test |
