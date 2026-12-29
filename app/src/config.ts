/** Replaced at build time with the version written in index.html. */
declare const __APP_VERSION__: string;
export const APP_VERSION = __APP_VERSION__;

/** True in the build served at /next/, which shares an origin (and so localStorage) with the live app. */
export const IS_PREVIEW = import.meta.env.VITE_PREVIEW === 'true';

export const LIVE_SHEET_ID = '1kqwLsheL2bbLcn6992MHA99zqvoxv8JrdEbioJLScZw';
export const DEFAULT_CLIENT_ID = '674713422029-okcbm6pe56s30ep2j11u9nmqrvug6scu.apps.googleusercontent.com';

// The live app uses these exact keys. The preview prefixes them, so neither
// app can ever read or change the other's data.
const key = (name: string) => (IS_PREVIEW ? `next_${name}` : name);
export const STORAGE_KEY = key('sass_bankbook_cashbook_2026_v7');
export const LEGACY_STORAGE_KEYS = [key('sass_bankbook_cashbook_2026_v6'), key('sass_bankbook_cashbook_2026_v5')];
export const SESSION_TOKEN_KEY = key('sass_oauth_token_2026_v1');
export const WAS_SIGNED_IN_KEY = key('sass_was_signed_in_v1');
export const ACTIVITY_QUEUE_KEY = key('sass_activity_queue_v1');
export const ACTIVITY_RECENT_KEY = key('sass_activity_recent_v1');
export const DEVICE_NAME_KEY = key('sass_device_name_v1');
export const HUB_HIDDEN_KEY = key('sass_hub_hidden_v1');
export const PROJECTION_KEY = key('sass_projection_v1');

/** The preview may read the live sheet but must never write to it. */
export const isWriteBlocked = (sheetId: string): boolean => IS_PREVIEW && sheetId.includes(LIVE_SHEET_ID);
