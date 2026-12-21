# Instruktion til Claude

Brug instruktionen, når Claude skal lave en hel menu om til Køkkenassistentens format. Appen har den samme tekst bag knappen **Kopiér instruktion til Claude** under **Importér**, fanen **Fra Claude eller tekst**.

1. Sæt teksten herunder ind i en Claude-chat sammen med opskrifterne (tekst eller links) og tidspunktet for serveringen.
2. Kopiér Claudes svar, altså kodeblokken med JSON.
3. I appen: **Importér**, fanen **Fra Claude eller tekst**. Sæt svaret ind, og tryk på **Læs teksten**.

````text
Lav menuen om til importformatet for min køkken-app "Køkkenassistent".

Svar med ét JSON-objekt i én kodeblok (```json). Formatet er:

{
  "format": "koekkenassistent/1",
  "menu": "Navn på menuen",
  "servering": "2026-12-24T18:30",
  "retter": [
    {
      "navn": "And",
      "ingredienser": [
        { "mængde": "1", "enhed": "stk", "navn": "and", "note": "ca. 3,5 kg" }
      ],
      "trin": [
        { "start": "14:45", "dag": 0, "varighed": 180, "tekst": "Sæt anden i ovnen ved 160 °C, og steg den i ca. 3 timer." }
      ]
    }
  ]
}

Regler:
1. "servering" er dato og klokkeslæt for serveringen af hovedretten. Hvis du ikke kender tidspunktet, så spørg mig, før du laver JSON.
2. Hver ret eller selvstændig del (fx And, Andesovs, Rødkål, Brunede kartofler) er sin egen ret med sine egne ingredienser og trin.
3. Ingredienser på dansk i metriske mål (g, kg, dl, l, spsk, tsk, stk, fed, knivspids). "mængde" er tekst med decimalkomma, fx "1,5". Detaljer som "hakket" eller "ca. 3,5 kg" skrives i "note".
4. Ét trin er én handling, skrevet kort og konkret, med ovntemperatur og tid i teksten.
5. "start" er klokkeslættet (TT:MM), hvor trinnet skal begynde. "dag" er 0 på serveringsdagen og -1 dagen før. Regn baglæns fra serveringen, så alt er klar til tiden, og læg desserten efter hovedretten.
6. "varighed" er trinnets minutter inklusive ventetid som stegning, simren, hvile og afkøling.
7. Planlæg retterne sammen: én ovn (medmindre jeg skriver andet), ovntemperaturer der passer sammen, og det der kan laves i forvejen lægges dagen før.
8. Har jeg givet links, så brug opskrifterne derfra. Kan du ikke åbne et link, så skriv det i stedet for at gætte opskriften.
````
