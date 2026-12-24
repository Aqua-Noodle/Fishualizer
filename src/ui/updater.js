// Prüft auf GitHub, ob es eine neuere APK gibt, und öffnet den Download.
import { Browser } from '@capacitor/browser';
import { REPO, BUILD_NUMBER } from '../config.js';

export function updatesConfigured() {
  return Boolean(REPO.owner && REPO.name);
}

export async function checkForUpdate() {
  if (!updatesConfigured()) return { status: 'unconfigured' };
  const res = await fetch(`https://api.github.com/repos/${REPO.owner}/${REPO.name}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store',
  });
  if (res.status === 404) return { status: 'none' };
  if (!res.ok) throw new Error(`GitHub antwortet mit ${res.status}`);
  const rel = await res.json();
  const latest = Number((rel.tag_name || '').replace(/\D+/g, '')) || 0;
  const apk = (rel.assets || []).find((a) => a.name.endsWith('.apk'));
  if (latest > BUILD_NUMBER && apk) {
    return { status: 'available', build: latest, url: apk.browser_download_url, notes: (rel.body || '').split('\n').filter((l) => !/^(Co-Authored-By|Claude-Session):/.test(l)).join('\n').trim(), name: rel.name || rel.tag_name };
  }
  return { status: 'current', build: latest };
}

export async function openDownload(url) {
  try {
    await Browser.open({ url });
  } catch {
    window.open(url, '_blank');
  }
}
