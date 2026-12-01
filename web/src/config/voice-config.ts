import { getVoiceConfig } from '../api/notes';

export interface VoiceConfig {
  maxSessionSeconds: number;
}

const DEFAULT_MAX_SESSION_SECONDS = 3600;

let cachedConfig: VoiceConfig | null = null;
let configPromise: Promise<VoiceConfig> | null = null;

export function getDefaultMaxSessionSeconds(): number {
  return DEFAULT_MAX_SESSION_SECONDS;
}

export async function loadVoiceConfig(): Promise<VoiceConfig> {
  if (cachedConfig) {
    return cachedConfig;
  }
  if (configPromise) {
    return configPromise;
  }
  configPromise = getVoiceConfig()
    .then((res) => {
      cachedConfig = {
        maxSessionSeconds: res.maxSessionSeconds ?? DEFAULT_MAX_SESSION_SECONDS,
      };
      return cachedConfig;
    })
    .catch(() => {
      cachedConfig = { maxSessionSeconds: DEFAULT_MAX_SESSION_SECONDS };
      return cachedConfig;
    });
  return configPromise;
}

export function getCachedVoiceConfig(): VoiceConfig | null {
  return cachedConfig;
}
