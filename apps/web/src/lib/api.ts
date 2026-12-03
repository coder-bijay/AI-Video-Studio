import { createApiClient } from '@uvs/api-client';

/** Public base URL of the API. NEXT_PUBLIC_* values ship to the browser: never put secrets here. */
export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

export const api = createApiClient({ baseUrl: API_BASE_URL });
