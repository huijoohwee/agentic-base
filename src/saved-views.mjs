import { BaseOperationError, assert, cloneJson } from './errors.mjs';
import { projectView } from './projectors.mjs';
import { allowedKeys, plainObject, validateFilter, validateId, validateName, validateSort } from './schema.mjs';

const VIEW_SETTINGS = {
  table: ['columns'],
  matrix: ['rowFieldId', 'columnFieldId'],
  kanban: ['groupFieldId', 'lanes'],
  calendar: ['dateFieldId', 'endFieldId'],
  timeline: ['dateFieldId', 'endFieldId', 'groupFieldId'],
};
/** What the reader supplies instead of the saved view, with a sample that lets the settings be checked. */
const READER_SETTINGS = { calendar: { month: '2000-01' }, timeline: { from: '2000-01-01', to: '2000-01-01' } };

/** The projectors own the view rules. Projecting no records checks the settings without a second copy of those rules. */
function assertProjects(table, view) {
  projectView({ table, records: [], view: { ...view, ...READER_SETTINGS[view.kind] } });
}

export function validateSavedView(input, table, limits, createId) {
  plainObject(input, 'saved view');
  allowedKeys(input, ['id', 'name', 'view', 'query'], ['name', 'view']);
  const settings = plainObject(input.view, 'view'), query = plainObject(input.query ?? {}, 'query');
  assert(Object.hasOwn(VIEW_SETTINGS, settings.kind), 'INVALID_VIEW', `Unsupported view kind: ${String(settings.kind)}`);
  assert(Object.keys(settings).every(key => key === 'kind' || VIEW_SETTINGS[settings.kind].includes(key)),
    'INVALID_VIEW', `A saved ${settings.kind} view contains an unsupported setting`);
  assert(Object.keys(query).every(key => key === 'filter' || key === 'sort'),
    'INVALID_QUERY', 'A saved view keeps a filter and a sort order only');
  const view = cloneJson(settings);
  assertProjects(table, view);
  return {
    id: validateId(input.id ?? createId(), 'view ID'),
    name: validateName(input.name, 'view name'),
    view,
    query: { filter: validateFilter(query.filter, table.fields, limits), sort: validateSort(query.sort, table.fields, limits) },
  };
}

/** A field change must leave every saved view usable. */
export function assertSavedViews(table, limits) {
  for (const saved of table.views ?? []) {
    try {
      validateSavedView(saved, table, limits);
    } catch (error) {
      if (!(error instanceof BaseOperationError)) throw error;
      throw new BaseOperationError('CONFLICT', `Update the saved view "${saved.name}" before changing this field`, { viewId: saved.id });
    }
  }
}

/** Resolve a request to one view and query. A saved view is read as stored; only its page and the dates shown may vary. */
export function resolveView(table, { viewId, view, query = {} }) {
  plainObject(query, 'query');
  if (viewId === undefined) return { view, query };
  const saved = table.views?.find(item => item.id === validateId(viewId, 'view ID'));
  assert(saved, 'NOT_FOUND', 'The saved view does not exist');
  const readable = Object.keys(READER_SETTINGS[saved.view.kind] ?? {});
  assert(view === undefined || (readable.length > 0 && Object.keys(plainObject(view, 'view')).every(key => readable.includes(key))),
    'INVALID_VIEW', 'Only the dates shown can vary when reading a saved view');
  assert(Object.keys(query).every(key => key === 'limit' || key === 'offset'),
    'INVALID_QUERY', 'Only the page can vary when reading a saved view');
  return { view: { ...saved.view, ...view }, query: { ...saved.query, ...query } };
}
