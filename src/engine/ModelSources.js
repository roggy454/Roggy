// Turns model "sources" into concrete download candidates.
//
// Supported source strings:
//   gh:owner/repo@ref/path/to/model.glb        GitHub file (raw.githubusercontent, jsDelivr mirror, LFS media)
//   https://github.com/owner/repo/blob/ref/... GitHub web links are converted automatically
//   https://raw.githubusercontent.com/...      raw GitHub
//   https://cdn.jsdelivr.net/gh/...            jsDelivr GitHub CDN
//   polyhaven:asset_id[@1k|2k|4k]              Poly Haven CC0 models via api.polyhaven.com
//   sketchfab:uid  or a sketchfab.com link     Sketchfab download API (needs your API token)
//   any https URL to .glb/.gltf/.fbx/.obj      direct download (the server must allow CORS)

export const MODEL_EXT = /\.(glb|gltf|fbx|obj)(\?|#|$)/i;

export function hostLabel(url) {
  try {
    const h = new URL(url, location.href).hostname;
    if (h.includes('githubusercontent') || h === 'github.com') return 'GitHub';
    if (h.includes('jsdelivr')) return 'GitHub (jsDelivr CDN)';
    if (h.includes('polyhaven')) return 'Poly Haven';
    if (h.includes('babylonjs')) return 'Babylon.js assets';
    if (h.includes('sketchfab')) return 'Sketchfab';
    if (h === location.hostname) return 'local pack';
    return h;
  } catch {
    return 'file';
  }
}

/** Parse any GitHub-ish URL or gh: spec into {owner, repo, ref, path}. */
export function parseGitHub(spec) {
  let m;
  if ((m = spec.match(/^gh:([^/]+)\/([^@/]+)@([^/]+)\/(.+)$/))) return { owner: m[1], repo: m[2], ref: m[3], path: m[4] };
  if ((m = spec.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:blob|raw)\/([^/]+)\/(.+?)(?:\?.*)?$/))) return { owner: m[1], repo: m[2], ref: m[3], path: m[4] };
  if ((m = spec.match(/^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/refs\/(?:heads|tags)\/([^/]+)\/(.+)$/))) return { owner: m[1], repo: m[2], ref: m[3], path: m[4] };
  if ((m = spec.match(/^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/))) return { owner: m[1], repo: m[2], ref: m[3], path: m[4] };
  if ((m = spec.match(/^https?:\/\/cdn\.jsdelivr\.net\/gh\/([^/]+)\/([^@/]+)@([^/]+)\/(.+)$/))) return { owner: m[1], repo: m[2], ref: m[3], path: m[4] };
  if ((m = spec.match(/^https?:\/\/media\.githubusercontent\.com\/media\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/))) return { owner: m[1], repo: m[2], ref: m[3], path: m[4] };
  return null;
}

export function githubCandidates(gh) {
  const { owner, repo, ref, path } = gh;
  const p = path.split('/').map(encodeURIComponent).join('/');
  return [
    `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${p}`,
    `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${ref}/${p}`,
    `https://media.githubusercontent.com/media/${owner}/${repo}/${ref}/${p}`, // Git LFS files
  ];
}

/**
 * Resolve a source to a list of plans: [{ url, urlMap?, label }]. Plans are tried in order.
 */
export async function resolveSource(spec, opts = {}) {
  if (spec instanceof File || spec instanceof Blob) {
    return [{ url: URL.createObjectURL(spec), file: spec, label: 'local file', name: spec.name || 'file' }];
  }
  spec = String(spec).trim();
  if (spec.startsWith('polyhaven:')) {
    const [id, res] = spec.slice(10).split('@');
    return [await polyHavenPlan(id, res || opts.resolution || '1k')];
  }
  if (spec.startsWith('sketchfab:') || /sketchfab\.com\/(3d-models|models)\//.test(spec)) {
    return [await sketchfabPlan(spec, opts.sketchfabToken)];
  }
  const gh = parseGitHub(spec);
  if (gh) return githubCandidates(gh).map((url) => ({ url, label: hostLabel(url), name: gh.path.split('/').pop() }));
  return [{ url: spec, label: hostLabel(spec), name: decodeURIComponent(spec.split('/').pop().split('?')[0]) }];
}

// ---------------- Poly Haven (CC0) ----------------

const PH_API = 'https://api.polyhaven.com';
let phList = null;

export async function polyHavenModels() {
  phList ??= fetch(`${PH_API}/assets?t=models`).then((r) => {
    if (!r.ok) throw new Error(`Poly Haven list failed (${r.status})`);
    return r.json();
  });
  const data = await phList;
  return Object.entries(data).map(([id, a]) => ({
    id,
    name: a.name || id,
    categories: a.categories || [],
    tags: a.tags || [],
    polycount: a.polycount || 0,
    dimensions: a.dimensions || null,
    authors: Object.keys(a.authors || {}).join(', '),
  }));
}

export async function polyHavenPlan(id, res = '1k') {
  const r = await fetch(`${PH_API}/files/${encodeURIComponent(id)}`);
  if (!r.ok) throw new Error(`Poly Haven asset "${id}" not found (${r.status})`);
  const files = await r.json();
  const byRes = files.gltf || {};
  const pick = byRes[res] || byRes['1k'] || byRes['2k'] || Object.values(byRes)[0];
  if (!pick?.gltf) throw new Error(`Poly Haven asset "${id}" has no glTF download`);
  // .gltf references relative files (textures/x.jpg, x.bin) that live elsewhere on the CDN:
  // map each relative path to its real URL.
  const urlMap = new Map();
  for (const [rel, info] of Object.entries(pick.gltf.include || {})) urlMap.set(rel, info.url);
  let bytes = pick.gltf.size || 0;
  for (const info of Object.values(pick.gltf.include || {})) bytes += info.size || 0;
  return { url: pick.gltf.url, urlMap, label: 'Poly Haven', name: id, bytes };
}

// ---------------- Sketchfab (needs a token; only downloadable models) ----------------

export async function sketchfabPlan(spec, token) {
  const uid = spec.startsWith('sketchfab:') ? spec.slice(10) : (spec.match(/([0-9a-f]{32})/) || [])[1];
  if (!uid) throw new Error('Could not find a Sketchfab model id in that link');
  if (!token) throw new Error('Sketchfab downloads need your API token (Sketchfab → Settings → Password & API)');
  const r = await fetch(`https://api.sketchfab.com/v3/models/${uid}/download`, { headers: { Authorization: `Token ${token}` } });
  if (!r.ok) throw new Error(`Sketchfab refused the download (${r.status}). Is the model downloadable?`);
  const d = await r.json();
  const glb = d.glb || d.gltf;
  if (!glb?.url) throw new Error('Sketchfab returned no glb download');
  if (!d.glb) throw new Error('Only the GLB download is supported (this model only offers a zip)');
  return { url: glb.url, label: 'Sketchfab', name: uid, bytes: glb.size };
}

// ---------------- GitHub repository browser ----------------

/** Parse "owner/repo", "owner/repo@ref", "owner/repo/tree/ref/sub/dir" or a github.com URL. */
export function parseRepo(input) {
  const s = String(input).trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
  const tree = s.match(/^([^/]+)\/([^/]+)\/tree\/([^/]+)(?:\/(.+))?$/);
  if (tree) return { owner: tree[1], repo: tree[2], ref: tree[3], dir: tree[4] || '' };
  const m = s.match(/^([^/]+)\/([^/@]+)(?:@([^/]+))?(?:\/(.+))?$/);
  if (!m) throw new Error('Use the form owner/repo (for example KhronosGroup/glTF-Sample-Assets)');
  return { owner: m[1], repo: m[2], ref: m[3] || null, dir: m[4] || '' };
}

/**
 * Lists every model file in a public GitHub repo. Uses the GitHub API (works for
 * huge repos, 60 requests/hour without a login) and falls back to jsDelivr's
 * listing API (repos under 50 MB). Returns { owner, repo, ref, files: [{ path, size, source }] }.
 */
export async function listGitHubModels(input) {
  const { owner, repo, ref, dir } = parseRepo(input);
  const keep = (path) => MODEL_EXT.test(path) && (!dir || path.startsWith(dir.replace(/\/$/, '') + '/'));
  let lastErr = null;
  try {
    const r = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref || 'HEAD')}?recursive=1`, { headers: { Accept: 'application/vnd.github+json' } });
    if (r.ok) {
      const data = await r.json();
      const useRef = ref || 'HEAD';
      const files = (data.tree || [])
        .filter((f) => f.type === 'blob' && keep(f.path))
        .map((f) => ({ path: f.path, size: f.size || 0, source: `gh:${owner}/${repo}@${useRef}/${f.path}` }));
      return { owner, repo, ref: useRef, files, truncated: !!data.truncated, via: 'GitHub API' };
    }
    lastErr = new Error(r.status === 404 ? `${owner}/${repo} not found (or private)` : r.status === 403 ? 'GitHub API rate limit reached' : `GitHub API error ${r.status}`);
    if (r.status === 404) throw lastErr;
  } catch (err) {
    if (err === lastErr && /not found/.test(err.message)) throw err;
    lastErr = err;
  }
  const ghErr = lastErr;
  for (const r of ref ? [ref] : ['main', 'master']) {
    const res = await fetch(`https://data.jsdelivr.com/v1/packages/gh/${owner}/${repo}@${r}?structure=flat`);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      lastErr = new Error(body.message ? `${owner}/${repo}@${r}: ${body.message}` : `${owner}/${repo}@${r}: HTTP ${res.status}`);
      continue;
    }
    const data = await res.json();
    const files = (data.files || [])
      .map((f) => ({ path: f.name.replace(/^\//, ''), size: f.size }))
      .filter((f) => keep(f.path))
      .map((f) => ({ ...f, source: `gh:${owner}/${repo}@${r}/${f.path}` }));
    return { owner, repo, ref: r, files, via: 'jsDelivr' };
  }
  throw new Error(`Could not list ${owner}/${repo}. GitHub: ${ghErr?.message || 'unavailable'}. jsDelivr: ${lastErr?.message || 'unavailable'}`);
}
