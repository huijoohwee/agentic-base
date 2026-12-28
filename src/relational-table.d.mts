export type RelationalColumnKind =
  | 'text'
  | 'number'
  | 'currency'
  | 'percent'
  | 'boolean'
  | 'date'
  | 'select'
  | 'multiSelect'
  | 'relation'
  | 'lookup'
  | 'rollup'
  | 'formula';

export type FilterOperator =
  | 'eq'
  | 'neq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'contains'
  | 'notContains'
  | 'in'
  | 'isEmpty'
  | 'notEmpty';

export type ConditionalTone = 'positive' | 'warning' | 'critical' | 'accent' | 'muted';

export type RollupAggregation = 'count' | 'sum' | 'avg' | 'min' | 'max';

export type RelationCellValue =
  | Readonly<{ targetTableId?: string; targetIds: readonly string[] }>
  | readonly string[];

export type RelationalColumnInput = {
  id: string;
  name?: string;
  label?: string;
  kind: RelationalColumnKind;
  options?: readonly string[];
  currency?: string;
  decimals?: number;
  targetTableId?: string;
  relationColumnId?: string;
  targetColumnId?: string;
  aggregation?: RollupAggregation;
  formula?: string | ((row: Readonly<Record<string, unknown>>) => unknown);
};

export type RelationalColumn = Readonly<{
  id: string;
  name: string;
  kind: RelationalColumnKind;
  options?: readonly string[];
  currency?: string;
  decimals?: number;
  targetTableId?: string;
  relationColumnId?: string;
  targetColumnId?: string;
  aggregation?: RollupAggregation;
  formula?: string | ((row: Readonly<Record<string, unknown>>) => unknown);
}>;

export type RelationalRow = Readonly<Record<string, unknown>>;

export type RelationalTable = Readonly<{
  id: string;
  name: string;
  primaryKey: string;
  columns: readonly RelationalColumn[];
  rows: readonly RelationalRow[];
}>;

export const RELATIONAL_TABLE_LIMITS: Readonly<{
  maxColumns: 64;
  maxRows: 2000;
  maxPatternLength: 256;
  maxPatternInputLength: 4096;
}>;
export const RELATIONAL_COLUMN_KINDS: readonly RelationalColumnKind[];
export const FILTER_OPERATORS: readonly FilterOperator[];
export const CONDITIONAL_TONES: readonly ConditionalTone[];
export const ROLLUP_AGGREGATIONS: readonly RollupAggregation[];

export function defineRelationalTable(input: {
  id: string;
  name: string;
  primaryKey?: string;
  columns: readonly RelationalColumnInput[];
  rows?: readonly Record<string, unknown>[];
}): RelationalTable;

export type RelationalFilterPredicate = {
  columnId: string;
  operator: FilterOperator;
  value?: unknown;
  matchCase?: boolean;
};

export type RelationalSortKey = {
  columnId: string;
  direction?: 'asc' | 'desc';
};

export type GroupColumnAggregate = Readonly<{
  sum: number;
  avg: number | null;
  min: number | null;
  max: number | null;
  count: number;
}>;

export type RelationalSplit = Readonly<{
  key: unknown;
  count: number;
  rows: readonly RelationalRow[];
  aggregates: Readonly<Record<string, GroupColumnAggregate>>;
}>;

/** `splits` is present when the query sets `splitBy`, with one entry per value in the same order for every group. */
export type RelationalGroup = RelationalSplit & Readonly<{ splits?: readonly RelationalSplit[] }>;

export function queryRelationalTable(
  table: RelationalTable,
  query?: {
    filters?: readonly RelationalFilterPredicate[];
    sorts?: readonly RelationalSortKey[];
    groupBy?: string | null;
    splitBy?: string | null;
    search?: string;
  },
): Readonly<{
  rows: readonly RelationalRow[];
  groups: readonly RelationalGroup[];
  splits?: readonly RelationalSplit[];
  totals?: Readonly<Record<string, GroupColumnAggregate>>;
}>;

export type ValidationRule =
  | { kind: 'required'; required?: boolean; message?: string }
  | { kind: 'oneOf'; options: readonly unknown[]; required?: boolean; message?: string }
  | { kind: 'numberRange'; min?: number; max?: number; integerOnly?: boolean; required?: boolean; message?: string }
  | { kind: 'dateRange'; minDate?: string; maxDate?: string; required?: boolean; message?: string }
  | { kind: 'textLength'; minLength?: number; maxLength?: number; required?: boolean; message?: string }
  | { kind: 'pattern'; pattern: string | RegExp; flags?: string; required?: boolean; message?: string }
  | {
      required?: boolean;
      oneOf?: readonly unknown[] | { options: readonly unknown[]; message?: string };
      numberRange?: { min?: number; max?: number; integerOnly?: boolean; message?: string };
      dateRange?: { minDate?: string; maxDate?: string; message?: string };
      textLength?: { minLength?: number; maxLength?: number; message?: string };
      pattern?: string | RegExp | { pattern: string | RegExp; flags?: string; message?: string };
      flags?: string;
      message?: string;
    };

export type ValidationResult = Readonly<{
  ok: boolean;
  code: string;
  message: string;
}>;

export type TableValidationError = Readonly<{
  rowId: string;
  columnId: string;
  code: string;
  message: string;
}>;

export function validateTableValue(
  value: unknown,
  rule: ValidationRule | readonly ValidationRule[],
): ValidationResult;

export function collectTableValidationErrors(
  table: RelationalTable,
  rulesByColumn?: Readonly<Record<string, ValidationRule | readonly ValidationRule[]>>,
): Readonly<{
  valid: boolean;
  errors: readonly TableValidationError[];
}>;

export type ConditionalFormattingRule =
  | {
      kind: 'greaterThan' | 'lessThan' | 'equals';
      columnId: string;
      value: unknown;
      tone?: ConditionalTone;
      bold?: boolean;
      scope?: 'cell' | 'row';
      targetColumnId?: string;
    }
  | {
      kind: 'between';
      columnId: string;
      min: number | string;
      max: number | string;
      tone?: ConditionalTone;
      bold?: boolean;
      scope?: 'cell' | 'row';
      targetColumnId?: string;
    }
  | {
      kind: 'containsText';
      columnId: string;
      value: string;
      matchCase?: boolean;
      tone?: ConditionalTone;
      bold?: boolean;
      scope?: 'cell' | 'row';
      targetColumnId?: string;
    }
  | {
      kind: 'topN';
      columnId: string;
      n?: number;
      tone?: ConditionalTone;
      bold?: boolean;
      scope?: 'cell' | 'row';
      targetColumnId?: string;
    }
  | {
      kind: 'dataBar';
      columnId: string;
      min?: number;
      max?: number;
      tone?: ConditionalTone;
      bold?: boolean;
      targetColumnId?: string;
    };

export type ConditionalCellFormat = Readonly<{
  tone: ConditionalTone;
  bold?: boolean;
  barRatio?: number;
}>;

export function evaluateConditionalFormatting(
  table: RelationalTable,
  rules?: readonly ConditionalFormattingRule[],
): Map<string, ConditionalCellFormat>;

export function resolveRelationalLookups(tables: readonly RelationalTable[]): readonly RelationalTable[];
export function resolveRelationalLookups(tables: Map<string, RelationalTable>): Map<string, RelationalTable>;
export function resolveRelationalLookups<T extends Record<string, RelationalTable>>(tables: T): Readonly<T>;

export function tableFromWorksheetRange(input: {
  id: string;
  name?: string;
  headers?: readonly string[];
  matrix: readonly (readonly unknown[])[];
  primaryKey?: string;
}): RelationalTable;

export function worksheetMatrixFromTable(
  table: RelationalTable,
  options?: { includeHeaders?: boolean },
): readonly (readonly unknown[])[];
