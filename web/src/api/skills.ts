declare const __API_BASE_URL__: string;
const API_BASE = __API_BASE_URL__;

export interface Skill {
  id: string;
  name: string;
  description: string;
  prompt: string;
  createdAt: string;
}

export interface SkillListResponse {
  total: number;
  items: Skill[];
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
    },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '请求失败');
    throw new Error(`${res.status}: ${text}`);
  }
  return res.json() as Promise<T>;
}

export function fetchSkills(): Promise<SkillListResponse> {
  return request<SkillListResponse>('/skills');
}
