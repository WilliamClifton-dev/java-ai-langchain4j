// Switch to 'origin' explicitly for direct HTTPS or Developer Tools loopback debugging.
export const API_TRANSPORT: 'cloud' | 'origin' = 'cloud';
export const API_ORIGIN = 'https://api.example.invalid';
// Keep these defaults empty in the repository. Configure device testing in an isolated build copy.
// AppSecret is server-only; never put AppSecret or session tokens here.
export const CLOUD_ENV_ID = '';
export const CLOUD_SERVICE_NAME = '';
