import { createBaseEngine, IndexedDBAdapter } from '../src/index.mjs';
import { mountDataView, mountRecordViewToolbar } from './browser-data-view.js?v=34';

const BASE_ID = 'tiktok_reels_base_v1';
const TABLE_ID = 'tiktok_reels_v3';
const ACTOR_ID = 'local_demo_operator';

// Field schema for a TikTok reel (video ad) stream.
const FIELDS = [
  { id: 'reel_id', name: 'Reel ID', type: 'text', required: true },
  { id: 'reel_name', name: 'Reel name', type: 'text', required: true },
  { id: 'campaign', name: 'Campaign', type: 'text' },
  { id: 'status', name: 'Status', type: 'text', required: true },
  { id: 'objective', name: 'Objective', type: 'text' },
  { id: 'budget_mode', name: 'Budget mode', type: 'text' },
  { id: 'budget', name: 'Budget', type: 'number' },
  { id: 'spend', name: 'Spend', type: 'number' },
  { id: 'impressions', name: 'Impressions', type: 'number' },
  { id: 'clicks', name: 'Clicks', type: 'number' },
  { id: 'video_id', name: 'Video ID', type: 'text' },
  { id: 'preview_url', name: 'Preview URL', type: 'text' },
  { id: 'video_cover_url', name: 'Video cover URL', type: 'text' },
];

// Sample reel stream representing the TikTok feed when no live gateway is reachable.
const SAMPLE_REELS = [
  { reel_id: 'ad_1001', reel_name: 'Holiday Reel · 15s', campaign: 'Holiday Sale 2026', status: 'CAMPAIGN_STATUS_ENABLED',
    objective: 'VIDEO_VIEWS', budget_mode: 'BUDGET_MODE_DAY', budget: 500, spend: 128.4, impressions: 42100, clicks: 1890 },
  { reel_id: 'ad_1002', reel_name: 'Holiday Reel · 30s', campaign: 'Holiday Sale 2026', status: 'CAMPAIGN_STATUS_ENABLED',
    objective: 'VIDEO_VIEWS', budget_mode: 'BUDGET_MODE_DAY', budget: 500, spend: 210.7, impressions: 68900, clicks: 3120 },
  { reel_id: 'ad_1003', reel_name: 'Holiday Reel · UGC', campaign: 'Holiday Sale 2026', status: 'CAMPAIGN_STATUS_PAUSED',
    objective: 'VIDEO_VIEWS', budget_mode: 'BUDGET_MODE_TOTAL', budget: 2000, spend: 1870.0, impressions: 152000, clicks: 7400 },
  { reel_id: 'ad_2001', reel_name: 'Brand Story · Founder', campaign: 'Brand Awareness Q1', status: 'CAMPAIGN_STATUS_ENABLED',
    objective: 'REACH', budget_mode: 'BUDGET_MODE_DAY', budget: 300, spend: 42.1, impressions: 88000, clicks: 640 },
  { reel_id: 'ad_2002', reel_name: 'Brand Story · Product', campaign: 'Brand Awareness Q1', status: 'CAMPAIGN_STATUS_DISABLED',
    objective: 'REACH', budget_mode: 'BUDGET_MODE_DAY', budget: 300, spend: 0, impressions: 0, clicks: 0 },
  { reel_id: 'ad_3001', reel_name: 'Conversion · Checkout', campaign: 'Spring Conversions', status: 'CAMPAIGN_STATUS_ENABLED',
    objective: 'CONVERSIONS', budget_mode: 'BUDGET_MODE_DAY', budget: 1000, spend: 890.3, impressions: 24500, clicks: 4100 },
  { reel_id: 'ad_3002', reel_name: 'Conversion · Lead Gen', campaign: 'Spring Conversions', status: 'CAMPAIGN_STATUS_ENABLED',
    objective: 'CONVERSIONS', budget_mode: 'BUDGET_MODE_TOTAL', budget: 5000, spend: 3210.5, impressions: 41200, clicks: 5600 },
  { reel_id: 'ad_3003', reel_name: 'Conversion · App Install', campaign: 'Spring Conversions', status: 'CAMPAIGN_STATUS_PAUSED',
    objective: 'APP_PROMOTION', budget_mode: 'BUDGET_MODE_DAY', budget: 750, spend: 540.2, impressions: 19800, clicks: 2900 },
  { reel_id: 'ad_4001', reel_name: 'Traffic · Blog', campaign: 'Content Traffic', status: 'CAMPAIGN_STATUS_ENABLED',
    objective: 'TRAFFIC', budget_mode: 'BUDGET_MODE_DAY', budget: 200, spend: 15.3, impressions: 12400, clicks: 980 },
  { reel_id: 'ad_4002', reel_name: 'Traffic · Landing', campaign: 'Content Traffic', status: 'CAMPAIGN_STATUS_ENABLED',
    objective: 'TRAFFIC', budget_mode: 'BUDGET_MODE_DAY', budget: 200, spend: 88.9, impressions: 33200, clicks: 2700 },
];

const engine = createBaseEngine({
  adapter: new IndexedDBAdapter({ databaseName: 'agentic_base_tiktok_reels_v1' }),
  authorize: ({ actorId, baseId }) => actorId === ACTOR_ID && baseId === BASE_ID,
});

const dom = Object.fromEntries(['setup', 'workspace', 'load-sample', 'fetch-live', 'gateway-url',
  'revision', 'message', 'feed-host', 'table-host', 'stream-host', 'view-toolbar', 'view-kind', 'row-field', 'col-field',
  'row-picker', 'col-picker', 'source', 'offline-state']
  .map(id => [id, document.getElementById(id)]));

const state = { baseRevision: null, view: 'matrix', layout: 'table', orientation: 'rows',
  total: 0, showing: 0, refreshTicket: 0, viewData: null, tableHandle: null, streamHandle: null,
  toolbarHandle: null, selectedRowIds: [] };

const PROJECTION_LABELS = { table: 'Flat table', matrix: 'Multi-dimensional (matrix)' };

function message(text, error = false) {
  dom.message.textContent = text;
  dom.message.classList.toggle('error', error);
}

async function execute(operation, payload = {}) {
  const result = await engine.execute({ contractVersion: 1, actorId: ACTOR_ID, operation, payload });
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.data;
}

function setRevision(revision) {
  state.baseRevision = revision;
  dom.revision.textContent = `Base revision ${revision} · ${state.total} reels`;
}

function cellText(value) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(cellText).filter(Boolean).join(', ');
  return String(value);
}

function tableColumns(fields) {
  return fields.map(field => ({ id: field.id, name: field.name,
    kind: field.type === 'select' || field.type === 'multi-select' ? field.type : 'text' }));
}

// Convert a projector result into the shared table model.
function sharedTableData(projection) {
  if (projection.kind === 'table') {
    const columns = tableColumns(projection.fields);
    const rows = projection.rows.map(row => ({ id: row.id, cells: row.cells.map(cellText) }));
    return { columns, rows };
  }
  if (projection.kind === 'matrix') {
    const cells = new Map(projection.cells.map(cell => [JSON.stringify([cell.rowKey, cell.columnKey]), cell]));
    const columns = [{ id: 'row-dimension', name: projection.rowField.name },
      ...projection.columns.map((column, index) => ({ id: `matrix-column-${index}`, name: cellText(column.value) || 'Unknown' }))];
    const rows = projection.rows.map((row, index) => ({
      id: `matrix-row-${index}`,
      cells: [cellText(row.value) || 'Unknown', ...projection.columns.map(column => {
        const cell = cells.get(JSON.stringify([row.key, column.key]));
        return cell ? `${cell.count} reel${cell.count === 1 ? '' : 's'}` : '—';
      })],
    }));
    return { columns, rows };
  }
  throw new TypeError(`Unsupported projection: ${String(projection.kind)}`);
}

async function ensureBase() {
  try { await execute('base.create', { id: BASE_ID, name: 'TikTok reels' }); }
  catch (error) { if (!error.message.startsWith('CONFLICT:')) throw error; }
}

async function ensureTable() {
  const tables = await execute('table.list', { baseId: BASE_ID });
  if (!tables.some(table => table.id === TABLE_ID)) {
    const base = await execute('base.get', { baseId: BASE_ID });
    try {
      await execute('table.create', { baseId: BASE_ID, expectedRevision: base.revision, id: TABLE_ID, name: 'TikTok reels', fields: FIELDS });
    } catch (error) {
      if (!error.message.startsWith('CONFLICT:') ||
        !(await execute('table.list', { baseId: BASE_ID })).some(table => table.id === TABLE_ID)) throw error;
    }
  }
}

async function replaceRecords(reels) {
  const existing = await execute('record.list', { baseId: BASE_ID, tableId: TABLE_ID, limit: 250 });
  for (const record of existing.items) {
    const base = await execute('base.get', { baseId: BASE_ID });
    await execute('record.delete', { baseId: BASE_ID, tableId: TABLE_ID, expectedRevision: base.revision, recordId: record.id, expectedRecordRevision: record.revision });
  }
  for (const reel of reels) {
    const base = await execute('base.get', { baseId: BASE_ID });
    const values = {};
    for (const field of FIELDS) values[field.id] = reel[field.id] ?? null;
    // Record IDs must be unique across the whole base, so scope by table.
    const recordId = `${TABLE_ID}:${reel.reel_id}`;
    try {
      await execute('record.create', { baseId: BASE_ID, tableId: TABLE_ID, expectedRevision: base.revision, id: recordId, values });
    } catch (error) {
      if (!error.message.startsWith('CONFLICT:')) throw error;
    }
  }
}

async function loadReels(reels, sourceLabel) {
  dom['load-sample'].disabled = true;
  dom['fetch-live'].disabled = true;
  try {
    await ensureBase();
    await ensureTable();
    await replaceRecords(reels);
    dom.workspace.hidden = false;
    dom.source.textContent = `Source: ${sourceLabel}`;
    await refresh();
  } catch (error) {
    message(error.message, true);
  } finally {
    dom['load-sample'].disabled = false;
    dom['fetch-live'].disabled = false;
  }
}

async function loadExistingOrSeed() {
  try {
    await ensureBase();
    await ensureTable();
    const existing = await execute('record.list', { baseId: BASE_ID, tableId: TABLE_ID, limit: 250 });
    dom.workspace.hidden = false;
    if (existing.total > 0) {
      dom.source.textContent = `Source: local cache (${existing.total} reels)`;
      await refresh();
      return;
    }
    await loadReels(SAMPLE_REELS, `sample reels (${SAMPLE_REELS.length})`);
  } catch (error) {
    message(error.message, true);
  }
}

// Map a live gateway MCP response (campaigns + ads) into the reel schema.
function reelsFromGateway(campaigns, ads) {
  const campaignById = new Map(campaigns.map(c => [String(c.campaign_id), c]));
  return ads.map(ad => {
    const campaign = campaignById.get(String(ad.campaign_id)) || {};
    return {
      reel_id: String(ad.ad_id ?? ad.reel_id),
      reel_name: ad.ad_name ?? ad.reel_name ?? `Reel ${ad.ad_id}`,
      campaign: campaign.campaign_name ?? ad.campaign_name ?? 'Unknown campaign',
      status: ad.status ?? campaign.status ?? 'CAMPAIGN_STATUS_DISABLED',
      objective: campaign.objective_type ?? ad.objective_type ?? 'REACH',
      budget_mode: campaign.budget_mode ?? 'BUDGET_MODE_DAY',
      budget: campaign.budget ?? null,
      spend: ad.spend ?? null,
      impressions: ad.impressions ?? null,
      clicks: ad.clicks ?? null,
      video_id: ad.video_id ?? ad.video_ids?.[0] ?? ad.creative?.video_id ?? null,
      preview_url: ad.preview_url ?? ad.video_url ?? ad.videos?.[0]?.url ?? null,
      video_cover_url: ad.video_cover_url ?? ad.image_url ?? ad.image_urls?.[0] ?? null,
    };
  });
}

async function callGatewayTool(name, args) {
  // Calls the hosted agentic-gateway MCP through the dev-server's same-origin proxy
  // (http://127.0.0.1:4174/gateway-mcp → http://127.0.0.1:8765/mcp) so browsers don't block CORS.
  const response = await fetch('/gateway-mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const text = await response.text();
  const match = text.match(/\{.*\}/s);
  const json = JSON.parse(match ? match[0] : text);
  if (json.error) throw new Error(json.error.message || JSON.stringify(json.error));
  const content = json.result?.content?.[0]?.text;
  return content ? JSON.parse(content) : json.result;
}

// TikTok ads are exposed through the hosted MCP provider: gateway.tiktok_ads.call_readonly.
async function callTikTokTool(tool, args = {}) {
  return callGatewayTool('gateway.tiktok_ads.call_readonly', { tool, arguments: args });
}

async function callHostedTikTokProvider(provider, tool, args = {}) {
  const result = await callGatewayTool('gateway.hosted_mcp.call_readonly', { provider, tool, arguments: args });
  return result.reply ?? result;
}

async function enrichReelsWithGatewayMedia(reels) {
  const enriched = reels.map(reel => ({ ...reel }));
  await Promise.all(enriched.map(async reel => {
    try {
      const detail = await callHostedTikTokProvider('tiktok-adlib', 'ad/detail', {
        fields: ['ad.id', 'ad.videos', 'ad.image_urls', 'ad.title'],
        ad_id: reel.reel_id,
      });
      const ad = detail.detail?.ad ?? detail.list?.[0] ?? {};
      reel.preview_url ??= ad.videos?.[0]?.url ?? null;
      reel.video_cover_url ??= ad.image_urls?.[0] ?? null;
      reel.reel_name = reel.reel_name || ad.title || reel.reel_id;
    } catch {}
  }));
  const videoIds = [...new Set(enriched.map(reel => reel.video_id).filter(Boolean))];
  if (!videoIds.length) return enriched;
  try {
    const asset = await callHostedTikTokProvider('tiktok-asset', 'video/info', { video_ids: videoIds });
    const byVideoId = new Map((asset.list ?? []).map(item => [String(item.video_id ?? ''), item]));
    for (const reel of enriched) {
      const media = byVideoId.get(String(reel.video_id ?? ''));
      if (!media) continue;
      reel.preview_url ??= media.preview_url ?? null;
      reel.video_cover_url ??= media.video_cover_url ?? null;
    }
  } catch {}
  return enriched;
}

async function fetchLiveFromGateway() {
  try {
    const campaigns = await callTikTokTool('campaign/get');
    const ads = await callTikTokTool('ad/get');
    const campaignList = Array.isArray(campaigns) ? campaigns : (campaigns.data?.list ?? campaigns.list ?? []);
    const adList = Array.isArray(ads) ? ads : (ads.data?.list ?? ads.list ?? []);
    const reels = await enrichReelsWithGatewayMedia(reelsFromGateway(campaignList, adList));
    if (!reels.length) throw new Error('Gateway returned no reels');
    await loadReels(reels, `live gateway (${reels.length} reels)`);
  } catch (error) {
    message(`Live fetch failed: ${error.message}`, true);
  }
}

function renderViewToolbar() {
  const subject = state.view === 'matrix' ? 'cells' : 'reels';
  const count = state.viewData?.rows.length ?? 0;
  const coverage = state.view === 'table' ? `${count} of ${state.total} reels`
    : `${count} ${subject} from ${state.showing} selected reels (${state.total} total)`;
  const controls = {
    label: 'Views', status: coverage, layout: state.layout, actions: [],
    onLayoutChange(layout) { state.layout = layout; renderSharedTable(); renderViewToolbar(); },
  };
  if (state.toolbarHandle) state.toolbarHandle.update(controls);
  else state.toolbarHandle = mountRecordViewToolbar(dom['view-toolbar'], controls);
}

function renderSharedTable() {
  if (!state.viewData) return;
  const view = {
    ...state.viewData,
    layout: state.layout,
    orientation: state.layout === 'multiDimensional' ? state.orientation : 'rows',
    ariaLabel: `${PROJECTION_LABELS[state.view]} projection of the TikTok reel stream`,
  };
  const visibleRowIds = new Set(view.rows.map(row => row.id));
  view.selectedRowIds = state.selectedRowIds.filter(id => visibleRowIds.has(id));
  view.onSelectionChange = selectedRowIds => {
    state.selectedRowIds = selectedRowIds;
    renderSharedTable();
  };
  if (state.layout === 'multiDimensional') {
    view.onOrientationChange = orientation => { state.orientation = orientation; renderSharedTable(); };
  }
  if (state.tableHandle) state.tableHandle.update(view);
  else {
    state.tableHandle = mountDataView(dom['table-host'], view);
    dom['table-host'].dataset.selectionTarget = 'tiktok-reels-data-view';
  }
}

async function refresh() {
  const ticket = ++state.refreshTicket;
  const tables = await execute('table.list', { baseId: BASE_ID });
  if (!tables.some(item => item.id === TABLE_ID)) throw new Error('The TikTok reels table is missing');
  const query = { limit: 250, sort: [{ fieldId: 'reel_name', direction: 'asc' }] };
  const rowField = dom['row-field'].value;
  const colField = dom['col-field'].value;
  const view = state.view === 'table' ? { kind: 'table' }
    : { kind: 'matrix', rowFieldId: rowField, columnFieldId: colField };
  // Fetch the selected projection and the flat reel-stream table in parallel.
  const [result, streamResult] = await Promise.all([
    execute('view.project', { baseId: BASE_ID, tableId: TABLE_ID, query, view }),
    execute('view.project', { baseId: BASE_ID, tableId: TABLE_ID, query, view: { kind: 'table' } }),
  ]);
  if (ticket !== state.refreshTicket) return;
  state.total = result.total;
  state.showing = Math.min(result.total, 250);
  state.selectedRowIds = [];
  setRevision(result.revision);
  state.viewData = sharedTableData(result.projection);
  // Matrix projections always use the multi-dimensional layout for the pivot control.
  state.layout = state.view === 'matrix' ? 'multiDimensional' : 'table';
  renderSharedTable();
  renderFeed(streamResult.projection);
  renderStream(streamResult.projection);
  renderViewToolbar();
  message(state.total ? '' : 'No reels loaded yet.');
}

function renderStream(projection) {
  const view = {
    ...sharedTableData(projection),
    layout: 'table',
    ariaLabel: 'TikTok reel stream (flat table)',
  };
  if (state.streamHandle) state.streamHandle.update(view);
  else {
    state.streamHandle = mountDataView(dom['stream-host'], view);
    dom['stream-host'].dataset.selectionTarget = 'tiktok-reels-stream-view';
  }
}

function stat(label, value) {
  const item = document.createElement('div');
  item.className = 'reel-stat';
  const statLabel = document.createElement('span');
  statLabel.className = 'reel-stat-label';
  statLabel.textContent = label;
  const statValue = document.createElement('span');
  statValue.className = 'reel-stat-value';
  statValue.textContent = value;
  item.append(statLabel, statValue);
  return item;
}

function mediaUrl(value) {
  return typeof value === 'string' && /^https?:\/\//.test(value) ? value : '';
}

const previewCache = new Map();

function colorPair(seed) {
  const palette = [
    ['#7c3aed', '#ec4899'],
    ['#2563eb', '#14b8a6'],
    ['#ea580c', '#f59e0b'],
    ['#16a34a', '#06b6d4'],
    ['#db2777', '#7c3aed'],
  ];
  let hash = 0;
  for (const ch of String(seed)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}

async function buildPreviewVideo(values) {
  const key = cellText(values.reel_id) || cellText(values.reel_name);
  if (previewCache.has(key)) return previewCache.get(key);
  if (typeof MediaRecorder !== 'function') return null;
  const [start, end] = colorPair(key);
  const canvas = document.createElement('canvas');
  canvas.width = 360;
  canvas.height = 640;
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(12);
  const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp9' });
  const chunks = [];
  recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
  const done = new Promise(resolve => recorder.onstop = () => resolve(URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }))));
  recorder.start();
  const frames = 24;
  for (let frame = 0; frame < frames; frame += 1) {
    const t = frame / (frames - 1);
    const gradient = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    gradient.addColorStop(0, start);
    gradient.addColorStop(1, end);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(15,23,42,0.22)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.beginPath();
    ctx.arc(80 + t * 180, 120 + t * 40, 70 + t * 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(30, 380 - t * 20, 300, 150);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 18px system-ui';
    ctx.fillText(cellText(values.campaign) || 'Campaign', 30, 470);
    ctx.font = '700 28px system-ui';
    ctx.fillText((cellText(values.reel_name) || 'Reel').slice(0, 18), 30, 510);
    ctx.font = '600 16px system-ui';
    ctx.fillText(`Objective ${cellText(values.objective) || 'Unknown'}`, 30, 545);
    ctx.fillText(`Clicks ${cellText(values.clicks) || '0'}`, 30, 572);
    await new Promise(resolve => setTimeout(resolve, 42));
  }
  recorder.stop();
  const url = await done;
  previewCache.set(key, url);
  return url;
}

async function enableHoverPreview(poster, values, video, badge) {
  const realPreview = mediaUrl(values.preview_url);
  if (realPreview) {
    if (video.src !== realPreview) video.src = realPreview;
    video.dataset.ready = 'true';
    badge.textContent = 'Real TikTok preview';
    try { await video.play(); } catch {}
    return;
  }
  if (!video.dataset.ready) {
    badge.textContent = 'Loading preview';
    const url = await buildPreviewVideo(values);
    if (!url) {
      badge.textContent = 'Preview unavailable';
      return;
    }
    video.src = url;
    video.dataset.ready = 'true';
    badge.textContent = 'Hover preview';
  }
  try { await video.play(); } catch {}
}

function renderFeed(projection) {
  if (projection.kind !== 'table') return;
  dom['feed-host'].replaceChildren();
  for (const row of projection.rows) {
    const values = Object.fromEntries(projection.fields.map((field, index) => [field.id, row.cells[index]]));
    const card = document.createElement('article');
    card.className = 'reel-card';
    card.dataset.reelFeedCard = row.id;

    const poster = document.createElement('section');
    poster.className = 'reel-poster';
    poster.tabIndex = 0;
    const coverUrl = mediaUrl(values.video_cover_url);
    if (coverUrl) {
      poster.style.backgroundImage = `linear-gradient(180deg, rgb(15 23 42 / .15), rgb(15 23 42 / .75)), url("${coverUrl.replace(/"/g, '\\"')}")`;
      poster.style.backgroundSize = 'cover';
      poster.style.backgroundPosition = 'center';
    }
    const video = document.createElement('video');
    video.className = 'reel-preview-video';
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = 'none';
    if (coverUrl) video.poster = coverUrl;
    const badge = document.createElement('span');
    badge.className = 'reel-preview-fallback';
    badge.textContent = mediaUrl(values.preview_url) ? 'Real TikTok preview' : 'Hover preview';
    const posterMeta = document.createElement('div');
    posterMeta.className = 'reel-poster-meta';
    const campaign = document.createElement('span');
    campaign.className = 'reel-campaign';
    campaign.textContent = cellText(values.campaign) || 'Unknown campaign';
    const title = document.createElement('strong');
    title.className = 'reel-title';
    title.textContent = cellText(values.reel_name) || cellText(values.reel_id) || 'Untitled reel';
    posterMeta.append(campaign, title);
    poster.append(video, badge, posterMeta);
    poster.addEventListener('pointerenter', () => { enableHoverPreview(poster, values, video, badge); });
    poster.addEventListener('focus', () => { enableHoverPreview(poster, values, video, badge); });
    poster.addEventListener('pointerleave', () => video.pause());
    poster.addEventListener('blur', () => video.pause());

    const grid = document.createElement('div');
    grid.className = 'reel-grid';
    grid.append(
      stat('Status', cellText(values.status) || 'Unknown'),
      stat('Objective', cellText(values.objective) || 'Unknown'),
      stat('Impressions', cellText(values.impressions) || '0'),
      stat('Clicks', cellText(values.clicks) || '0'),
      stat('Spend', cellText(values.spend) || '0'),
      stat('Budget', cellText(values.budget) || '0'),
    );

    card.append(poster, grid);
    dom['feed-host'].append(card);
  }
}

dom['load-sample'].addEventListener('click', () => loadReels(SAMPLE_REELS, `sample reels (${SAMPLE_REELS.length})`));
dom['fetch-live'].addEventListener('click', fetchLiveFromGateway);
dom['view-kind'].addEventListener('change', () => {
  state.view = dom['view-kind'].value;
  const matrix = state.view === 'matrix';
  dom['row-picker'].hidden = !matrix;
  dom['col-picker'].hidden = !matrix;
  refresh().catch(error => message(error.message, true));
});
dom['row-field'].addEventListener('change', () => {
  if (dom['row-field'].value === dom['col-field'].value) {
    message('Row and column dimensions must differ', true);
    return;
  }
  refresh().catch(error => message(error.message, true));
});
dom['col-field'].addEventListener('change', () => {
  if (dom['row-field'].value === dom['col-field'].value) {
    message('Row and column dimensions must differ', true);
    return;
  }
  refresh().catch(error => message(error.message, true));
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => {
    dom['offline-state'].textContent = 'App shell cached for offline reload';
  }).catch(() => {
    dom['offline-state'].textContent = 'Offline app shell unavailable on this origin';
  });
} else {
  dom['offline-state'].textContent = 'Service workers are unavailable on this browser';
}

loadExistingOrSeed().catch(error => message(error.message, true));
