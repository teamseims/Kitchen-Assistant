// Entry point of the Supabase Edge Function "recipe-import". The logic is in handler.ts.
import { handle } from './handler.ts';

Deno.serve(handle);
