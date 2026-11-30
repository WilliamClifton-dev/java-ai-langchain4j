// Switch to 'origin' explicitly for direct HTTPS or Developer Tools loopback debugging.
export const API_TRANSPORT: 'cloud' | 'origin' = 'cloud';
export const API_ORIGIN = 'https://api.example.invalid';
// Copy the environment ID and service name from the target console for device testing.
// These identifiers are not credentials. Never put AppSecret or session tokens here.
export const CLOUD_ENV_ID = '';
export const CLOUD_SERVICE_NAME = '';
