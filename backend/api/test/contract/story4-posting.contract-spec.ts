import { readFileSync } from 'node:fs';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { resolve } from 'node:path';
import { Duplex } from 'node:stream';
import { INestApplication, RequestMethod, Type } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { load } from 'js-yaml';
import { BearerAuthGuard } from '../../src/common/guards/bearer-auth.guard';
import { AccountingModule } from '../../src/modules/accounting/accounting.module';

type JsonObject = Record<string, unknown>;
type OperationKey = readonly [method: string, path: string];

const CONTRACT_PATH = resolve(
  __dirname,
  '../../../../specs/003-accounting-foundation/contracts/openapi.yaml',
);
const DOCUMENT = load(readFileSync(CONTRACT_PATH, 'utf8')) as JsonObject;
const PATHS = DOCUMENT.paths as Record<string, JsonObject>;

const BASELINE_OPERATIONS: readonly OperationKey[] = [
  ['get', '/capabilities'],
  ['get', '/accounts'],
  ['post', '/accounts'],
  ['get', '/accounts/{accountId}'],
  ['patch', '/accounts/{accountId}'],
  ['get', '/dimension-definitions'],
  ['post', '/dimension-definitions'],
  ['patch', '/dimension-definitions/{definitionId}'],
  ['get', '/dimension-values'],
  ['post', '/dimension-values'],
  ['patch', '/dimension-values/{valueId}'],
  ['get', '/dimension-rules'],
  ['post', '/dimension-rules'],
  ['patch', '/dimension-rules/{ruleId}'],
  ['get', '/journals'],
  ['post', '/journals'],
  ['patch', '/journals/{journalId}'],
  ['get', '/currencies'],
  ['put', '/currencies/{currencyCode}'],
  ['get', '/drafts'],
  ['post', '/drafts'],
  ['get', '/drafts/{draftId}'],
  ['put', '/drafts/{draftId}'],
  ['post', '/drafts/{draftId}/validate'],
];

const STORY_FOUR_OPERATIONS: readonly OperationKey[] = [
  ['get', '/drafts/{draftId}/posting-preview'],
  ['post', '/drafts/{draftId}/post'],
  ['get', '/posting-approvals'],
  ['get', '/posting-approvals/{approvalId}'],
  ['post', '/posting-approvals/{approvalId}/approve'],
  ['get', '/posted-entries/{entryId}'],
  ['get', '/sources/{sourceId}/posted-entries'],
];

const AUTHORIZED_OPENAPI = [...BASELINE_OPERATIONS, ...STORY_FOUR_OPERATIONS]
  .map(([method, path]) => `${method} ${path}`)
  .sort();
const AUTHORIZED_RUNTIME = AUTHORIZED_OPENAPI.map((entry) => {
  const [method, path] = entry.split(' ');
  return `${method} /v1/accounting${path.replace(/{([^}]+)}/g, ':$1')}`;
}).sort();
const STORY_FOUR_RUNTIME = STORY_FOUR_OPERATIONS.map(
  ([method, path]) => `${method} /v1/accounting${path.replace(/{([^}]+)}/g, ':$1')}`,
).sort();

const EXACT_STATUSES: Record<string, string[]> = {
  'get /drafts/{draftId}/posting-preview': ['200', '401', '403', '404', '409', '422', '503'],
  'post /drafts/{draftId}/post': [
    '200',
    '201',
    '202',
    '401',
    '403',
    '404',
    '409',
    '412',
    '422',
    '503',
  ],
  'get /posting-approvals': ['200', '401', '403', '404', '503'],
  'get /posting-approvals/{approvalId}': ['200', '401', '403', '404', '409', '422', '503'],
  'post /posting-approvals/{approvalId}/approve': [
    '200',
    '201',
    '401',
    '403',
    '404',
    '409',
    '412',
    '422',
    '503',
  ],
  'get /posted-entries/{entryId}': ['200', '401', '403', '404', '503'],
  'get /sources/{sourceId}/posted-entries': ['200', '401', '403', '404', '503'],
};

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'trace']);
const UUID = { type: 'string', format: 'uuid' };
const TEXT = { type: 'string', minLength: 1 };
const MONEY = { type: 'string', pattern: '^-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?$' };
const DATE = { type: 'string', format: 'date' };
const DATE_TIME = { type: 'string', format: 'date-time' };
const STRONG_ETAG_PATTERN = '^"[1-9][0-9]*"$';
const ERROR_STATUSES = new Set(['401', '403', '404', '409', '412', '422', '503']);
const NATIVE_LEAKAGE =
  /(?:odoo|account\.move|res\.|database(?:name)?|db(?:name)?|rpc|native(?:model|id|action)?)/i;
const localizedScalar = { oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] };

const closed = (
  properties: Record<string, JsonObject>,
  required = Object.keys(properties),
): JsonObject => ({
  type: 'object',
  additionalProperties: false,
  required,
  properties,
});
const arrayOf = (items: JsonObject): JsonObject => ({ type: 'array', items });

const sourceSchema = closed({ sourceId: UUID, sourceType: TEXT, sourceLinkId: UUID });
const dimensionSchema = closed({ definitionId: UUID, valueId: UUID, code: TEXT, name: TEXT });
const lineSchema = closed({
  lineId: UUID,
  draftLineId: UUID,
  accountId: UUID,
  accountCode: TEXT,
  description: TEXT,
  transactionAmount: MONEY,
  baseDebit: MONEY,
  baseCredit: MONEY,
  currencyCode: { type: 'string', pattern: '^[A-Z]{3}$' },
  rate: MONEY,
  rateSourceKind: { type: 'string', enum: ['configured_provider', 'manual_override'] },
  dimensions: arrayOf(dimensionSchema),
  rounding: { type: 'boolean' },
});
const totalsSchema = closed({
  baseDebit: MONEY,
  baseCredit: MONEY,
  currencyCode: { type: 'string', pattern: '^[A-Z]{3}$' },
});
const policySchema = closed({
  policyId: UUID,
  version: { type: 'integer', minimum: 1 },
  effectiveDate: DATE,
  snapshotHash: TEXT,
});
const periodSchema = closed({
  periodId: UUID,
  state: { type: 'string', enum: ['open', 'soft_close', 'finance_review', 'hard_close'] },
  version: { type: 'integer', minimum: 1 },
  allowed: { type: 'boolean' },
  reasonRequired: { type: 'boolean' },
});
const approvalEvaluationSchema = closed({
  makerCheckerEnabled: { type: 'boolean' },
  required: { type: 'boolean' },
  configurationId: UUID,
  configurationVersion: { type: 'integer', minimum: 1 },
  criterionKey: TEXT,
});
const roundingSchema = closed({
  applied: { type: 'boolean' },
  amount: MONEY,
  accountId: UUID,
  ruleVersion: { type: 'integer', minimum: 1 },
});
const previewSchema = closed({
  draftId: UUID,
  draftVersion: { type: 'integer', minimum: 1 },
  validationRunId: UUID,
  previewDigest: TEXT,
  accountingDate: DATE,
  journalId: UUID,
  description: TEXT,
  lines: { type: 'array', minItems: 2, items: lineSchema },
  totals: totalsSchema,
  dimensions: arrayOf(dimensionSchema),
  source: sourceSchema,
  period: periodSchema,
  policy: policySchema,
  approval: approvalEvaluationSchema,
  rounding: roundingSchema,
});
const postedOutcomeSchema = closed({
  outcome: { type: 'string', enum: ['posted'] },
  entryId: UUID,
  receiptId: UUID,
  auditEventId: UUID,
  operationId: UUID,
  sourceLinkIds: arrayOf(UUID),
  replayed: { type: 'boolean' },
});
const approvalOutcomeSchema = closed({
  outcome: { type: 'string', enum: ['approval_required'] },
  approvalId: UUID,
  receiptId: UUID,
  auditEventId: UUID,
  operationId: UUID,
  status: { type: 'string', enum: ['pending'] },
  replayed: { type: 'boolean' },
});
const pendingItemSchema = closed({
  approvalId: UUID,
  draftId: UUID,
  draftVersion: { type: 'integer', minimum: 1 },
  makerId: UUID,
  accountingDate: DATE,
  description: TEXT,
  totals: totalsSchema,
  createdAt: DATE_TIME,
});
const pendingPageSchema = closed({
  items: arrayOf(pendingItemSchema),
  nextCursor: { type: 'string', minLength: 1, maxLength: 512, nullable: true },
});
const frozenCandidateSchema = closed({
  draftId: UUID,
  draftVersion: { type: 'integer', minimum: 1 },
  validationRunId: UUID,
  makerId: UUID,
  candidateFingerprint: TEXT,
  source: sourceSchema,
  totals: totalsSchema,
  policy: policySchema,
  period: periodSchema,
  approval: approvalEvaluationSchema,
});
const approvalDetailSchema = closed({
  approvalId: UUID,
  status: { type: 'string', enum: ['pending', 'approved', 'stale'] },
  frozenCandidate: frozenCandidateSchema,
  currentPreview: previewSchema,
  previewDigest: TEXT,
});
const postedEntrySchema = closed({
  entryId: UUID,
  companyId: UUID,
  status: { type: 'string', enum: ['posted'] },
  accountingDate: DATE,
  journalId: UUID,
  description: TEXT,
  draftId: UUID,
  draftVersion: { type: 'integer', minimum: 1 },
  validationRunId: UUID,
  lines: { type: 'array', minItems: 2, items: lineSchema },
  totals: totalsSchema,
  sources: { type: 'array', minItems: 1, items: sourceSchema },
  policy: policySchema,
  period: periodSchema,
  approvalId: { type: 'string', format: 'uuid', nullable: true },
  authorizationActorId: UUID,
  operationId: UUID,
  receiptId: UUID,
  auditEventId: UUID,
  postedAt: DATE_TIME,
});
const sourceEntriesSchema = closed({
  sourceId: UUID,
  links: arrayOf(
    closed({
      sourceLinkId: UUID,
      entryId: UUID,
      relationship: { type: 'string', enum: ['origin'] },
    }),
  ),
});

const SUCCESS_SCHEMAS: Record<string, JsonObject> = {
  'get /drafts/{draftId}/posting-preview 200': previewSchema,
  'post /drafts/{draftId}/post 200': { oneOf: [postedOutcomeSchema, approvalOutcomeSchema] },
  'post /drafts/{draftId}/post 201': postedOutcomeSchema,
  'post /drafts/{draftId}/post 202': approvalOutcomeSchema,
  'get /posting-approvals 200': pendingPageSchema,
  'get /posting-approvals/{approvalId} 200': approvalDetailSchema,
  'post /posting-approvals/{approvalId}/approve 200': postedOutcomeSchema,
  'post /posting-approvals/{approvalId}/approve 201': postedOutcomeSchema,
  'get /posted-entries/{entryId} 200': postedEntrySchema,
  'get /sources/{sourceId}/posted-entries 200': sourceEntriesSchema,
};

function decodePointerToken(token: string): string {
  return token.replace(/~1/g, '/').replace(/~0/g, '~');
}
function resolveRef(ref: unknown): JsonObject {
  if (typeof ref !== 'string' || !ref.startsWith('#/'))
    throw new Error(`Invalid/external reference: ${String(ref)}`);
  return ref
    .slice(2)
    .split('/')
    .map(decodePointerToken)
    .reduce<unknown>((node, segment) => {
      if (!node || typeof node !== 'object' || !(segment in node))
        throw new Error(`Unresolved ${ref} at ${segment}`);
      return (node as JsonObject)[segment];
    }, DOCUMENT) as JsonObject;
}
function resolved(node: JsonObject): JsonObject {
  return node.$ref === undefined ? node : resolveRef(node.$ref);
}
function pathItem(path: string): JsonObject {
  const item = PATHS[path];
  if (!item) throw new Error(`Story 4 OpenAPI path is missing: ${path}`);
  return item;
}
function operation(method: string, path: string): JsonObject {
  const candidate = pathItem(path)[method];
  if (!candidate || typeof candidate !== 'object')
    throw new Error(`Story 4 OpenAPI operation is missing: ${method.toUpperCase()} ${path}`);
  return candidate as JsonObject;
}
function operationEntries(): Array<[string, string]> {
  return Object.entries(PATHS).flatMap(([path, item]) =>
    Object.entries(item)
      .filter(([method, value]) => HTTP_METHODS.has(method) && value && typeof value === 'object')
      .map(([method]) => [method, path] as [string, string]),
  );
}
function effectiveParameters(method: string, path: string): JsonObject[] {
  const combined = [
    ...((pathItem(path).parameters as JsonObject[] | undefined) ?? []),
    ...((operation(method, path).parameters as JsonObject[] | undefined) ?? []),
  ].map(resolved);
  const byIdentity = new Map<string, JsonObject>();
  for (const item of combined)
    byIdentity.set(`${String(item.in)}:${String(item.name).toLowerCase()}`, item);
  return [...byIdentity.values()];
}
function assertParameter(
  method: string,
  path: string,
  where: string,
  name: string,
  required: boolean,
  schema: JsonObject,
): void {
  const actual = effectiveParameters(method, path).find(
    (item) => item.in === where && String(item.name).toLowerCase() === name.toLowerCase(),
  );
  if (!actual) throw new Error(`${method.toUpperCase()} ${path} omits ${where} parameter ${name}`);
  expect(actual).toEqual({ ...actual, name, in: where, required, schema });
}
function response(method: string, path: string, status: string): JsonObject {
  const item = (operation(method, path).responses as Record<string, JsonObject> | undefined)?.[
    status
  ];
  if (!item) throw new Error(`${method.toUpperCase()} ${path} omits response ${status}`);
  return resolved(item);
}
function jsonSchema(container: JsonObject, context: string): JsonObject {
  const content = container.content as JsonObject | undefined;
  expect(Object.keys(content ?? {})).toEqual(['application/json']);
  const schema = (content?.['application/json'] as JsonObject | undefined)?.schema as
    JsonObject | undefined;
  if (!schema) throw new Error(`${context} has no application/json schema`);
  return resolved(schema);
}
function requestSchema(method: string, path: string): JsonObject {
  const body = operation(method, path).requestBody as JsonObject | undefined;
  expect(body?.required).toBe(true);
  return jsonSchema(body ?? {}, `${method.toUpperCase()} ${path} request`);
}
function assertClosedObject(
  schema: JsonObject,
  properties: Record<string, JsonObject>,
  required: string[],
): void {
  expect(schema).toEqual({ type: 'object', additionalProperties: false, required, properties });
}
function assertPublicClosedSchema(node: JsonObject, seen = new Set<JsonObject>()): void {
  const schema = resolved(node);
  if (seen.has(schema)) return;
  seen.add(schema);
  if (schema.type === 'object' || schema.properties) {
    expect(schema.additionalProperties).toBe(false);
    for (const [name, child] of Object.entries(
      (schema.properties as Record<string, JsonObject>) ?? {},
    )) {
      if (/(?:^id$|Id$|Ids$)/.test(name)) {
        const candidate = resolved(child);
        if (candidate.type === 'array')
          expect(resolved(candidate.items as JsonObject)).toEqual(UUID);
        else if (candidate.nullable !== true)
          expect(candidate).toEqual(expect.objectContaining(UUID));
      }
      assertPublicClosedSchema(child, seen);
    }
  }
  if (schema.type === 'array') assertPublicClosedSchema(schema.items as JsonObject, seen);
  for (const keyword of ['allOf', 'oneOf', 'anyOf'] as const)
    for (const child of (schema[keyword] as JsonObject[] | undefined) ?? [])
      assertPublicClosedSchema(child, seen);
  expect(JSON.stringify(schema)).not.toMatch(NATIVE_LEAKAGE);
}
function joinRoute(base: unknown, child: unknown): string {
  return `/${[base, child]
    .map((part) => String(part ?? '').replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/')}`;
}
function controllerOperations(): string[] {
  const controllers = (Reflect.getMetadata('controllers', AccountingModule) ??
    []) as Type<unknown>[];
  return controllers
    .flatMap((controller) => {
      const bases = Reflect.getMetadata(PATH_METADATA, controller) as string | string[] | undefined;
      return Object.getOwnPropertyNames(controller.prototype).flatMap((property) => {
        const handler = (controller.prototype as Record<string, unknown>)[property];
        if (typeof handler !== 'function') return [];
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        const children = Reflect.getMetadata(PATH_METADATA, handler) as
          string | string[] | undefined;
        if (method === undefined || children === undefined) return [];
        return (Array.isArray(bases) ? bases : [bases ?? '']).flatMap((base) =>
          (Array.isArray(children) ? children : [children]).map(
            (child) => `${RequestMethod[method].toLowerCase()} ${joinRoute(base, child)}`,
          ),
        );
      });
    })
    .sort();
}

async function dispatchUnauthenticated(
  app: INestApplication,
  method: string,
  url: string,
): Promise<number> {
  const socket = new Duplex({
    read() {
      this.push(null);
    },
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
  const incoming = new IncomingMessage(socket as Socket);
  incoming.method = method.toUpperCase();
  incoming.url = url;
  incoming.headers = {};
  const outgoing = new ServerResponse(incoming);
  outgoing.assignSocket(socket as Socket);
  const completed = new Promise<number>((resolveStatus, reject) => {
    outgoing.once('finish', () => resolveStatus(outgoing.statusCode));
    outgoing.once('error', reject);
  });
  (app.getHttpAdapter().getInstance() as (req: IncomingMessage, res: ServerResponse) => void)(
    incoming,
    outgoing,
  );
  incoming.push(null);
  return completed;
}

describe('T159 Story 4 additive OpenAPI contract', () => {
  it('allows exactly the established accounting contract plus the seven commissioned operations', () => {
    expect(
      operationEntries()
        .map(([method, path]) => `${method} ${path}`)
        .sort(),
    ).toEqual(AUTHORIZED_OPENAPI);
  });

  it.each(STORY_FOUR_OPERATIONS)(
    'uses exact auth, scope, locale, and correlation parameters on %s %s',
    (method, path) => {
      const op = operation(method, path);
      const security = Object.prototype.hasOwnProperty.call(op, 'security')
        ? op.security
        : DOCUMENT.security;
      expect(security).toEqual([{ bearerAuth: [] }]);
      assertParameter(method, path, 'header', 'X-KEMFAI-Company-Id', true, UUID);
      assertParameter(method, path, 'header', 'Accept-Language', false, {
        type: 'string',
        enum: ['en', 'ar'],
        default: 'en',
      });
      assertParameter(method, path, 'header', 'X-Correlation-Id', false, UUID);
    },
  );

  it('defines all path identifiers and the validation run as required public UUIDs', () => {
    for (const [method, path] of STORY_FOUR_OPERATIONS)
      for (const id of [...path.matchAll(/{([^}]+)}/g)].map((match) => match[1]))
        assertParameter(method, path, 'path', id, true, UUID);
    assertParameter(
      'get',
      '/drafts/{draftId}/posting-preview',
      'query',
      'validationRunId',
      true,
      UUID,
    );
  });

  it('defines the pending-only stable inbox pagination contract', () => {
    assertParameter('get', '/posting-approvals', 'query', 'status', true, {
      type: 'string',
      enum: ['pending'],
    });
    assertParameter('get', '/posting-approvals', 'query', 'cursor', false, {
      type: 'string',
      maxLength: 512,
    });
    assertParameter('get', '/posting-approvals', 'query', 'limit', false, {
      type: 'integer',
      minimum: 1,
      maximum: 200,
      default: 50,
    });
  });

  it.each([
    ['post', '/drafts/{draftId}/post'],
    ['post', '/posting-approvals/{approvalId}/approve'],
  ] as const)(
    'requires the exact command headers and strong single If-Match on %s %s',
    (method, path) => {
      assertParameter(method, path, 'header', 'Idempotency-Key', true, {
        type: 'string',
        minLength: 8,
        maxLength: 128,
      });
      assertParameter(method, path, 'header', 'If-Match', true, {
        type: 'string',
        pattern: STRONG_ETAG_PATTERN,
      });
      const grammar = new RegExp(STRONG_ETAG_PATTERN);
      expect(grammar.test('"1"')).toBe(true);
      for (const forbidden of ['W/"1"', '*', '"1", "2"', '1', '"0"']) {
        expect(grammar.test(forbidden)).toBe(false);
      }
    },
  );

  it('closes both human command bodies to the normative signed fields', () => {
    assertClosedObject(
      requestSchema('post', '/drafts/{draftId}/post'),
      {
        draftVersion: { type: 'integer', minimum: 1 },
        validationRunId: UUID,
        previewDigest: { type: 'string', minLength: 1, maxLength: 512 },
        confirmation: { type: 'string', enum: ['POST'] },
        reason: { type: 'string', minLength: 1, maxLength: 2000 },
      },
      ['draftVersion', 'validationRunId', 'previewDigest', 'confirmation'],
    );
    expect(requestSchema('post', '/drafts/{draftId}/post')['x-kemfai-requiredWhen']).toEqual({
      reason: ['effectivePeriodRuleRequiresReason', 'configuredApprovalRuleRequiresReason'],
    });
    assertClosedObject(
      requestSchema('post', '/posting-approvals/{approvalId}/approve'),
      {
        previewDigest: { type: 'string', minLength: 1, maxLength: 512 },
        confirmation: { type: 'string', enum: ['APPROVE'] },
      },
      ['previewDigest', 'confirmation'],
    );
  });

  it.each(STORY_FOUR_OPERATIONS)('declares the exact status set for %s %s', (method, path) => {
    expect(Object.keys(operation(method, path).responses as JsonObject).sort()).toEqual(
      [...EXACT_STATUSES[`${method} ${path}`]].sort(),
    );
  });

  it('declares exact response headers on every success outcome', () => {
    for (const [method, path] of STORY_FOUR_OPERATIONS) {
      for (const status of EXACT_STATUSES[`${method} ${path}`].filter((code) =>
        code.startsWith('2'),
      )) {
        const expected =
          method === 'get' &&
          (path === '/drafts/{draftId}/posting-preview' ||
            path === '/posting-approvals/{approvalId}')
            ? { ETag: { type: 'string', pattern: STRONG_ETAG_PATTERN } }
            : {};
        const actual = response(method, path, status).headers as
          Record<string, JsonObject> | undefined;
        expect(
          Object.fromEntries(
            Object.entries(actual ?? {}).map(([name, header]) => [name, resolved(header).schema]),
          ),
        ).toEqual(expected);
      }
    }
  });

  it('uses exact closed semantic schemas for every success route and outcome', () => {
    for (const [key, expected] of Object.entries(SUCCESS_SCHEMAS)) {
      const [method, path, status] = key.split(' ');
      const actual = jsonSchema(response(method, path, status), key);
      expect(actual).toEqual(expected);
      assertPublicClosedSchema(actual);
    }
  });

  it('uses one exact OpenAPI-3.0-compatible localized closed error envelope', () => {
    let canonical: JsonObject | undefined;
    for (const [method, path] of STORY_FOUR_OPERATIONS)
      for (const status of EXACT_STATUSES[`${method} ${path}`].filter((code) =>
        ERROR_STATUSES.has(code),
      )) {
        const schema = jsonSchema(response(method, path, status), `${method} ${path} ${status}`);
        canonical ??= schema;
        expect(schema).toEqual(canonical);
      }
    expect(canonical).toEqual(
      closed(
        {
          statusCode: { type: 'integer', minimum: 400, maximum: 599 },
          code: { type: 'string', pattern: '^KEMFAI_[A-Z0-9_]+$' },
          messageKey: { type: 'string', pattern: '^accounting\\.posting\\.[a-z0-9_.-]+$' },
          messageParams: { type: 'object', additionalProperties: localizedScalar },
          correlationId: UUID,
          issues: arrayOf(
            closed(
              {
                code: { type: 'string', pattern: '^KEMFAI_[A-Z0-9_]+$' },
                messageKey: { type: 'string', pattern: '^accounting\\.posting\\.[a-z0-9_.-]+$' },
                messageParams: { type: 'object', additionalProperties: localizedScalar },
                path: { type: 'string', minLength: 1, maxLength: 512 },
              },
              ['code', 'messageKey', 'messageParams'],
            ),
          ),
        },
        ['statusCode', 'code', 'messageKey', 'messageParams', 'correlationId'],
      ),
    );
  });

  it('keeps every commissioned read bodyless and the entire contract free of native leakage', () => {
    for (const [method, path] of STORY_FOUR_OPERATIONS.filter(([verb]) => verb === 'get'))
      expect(operation(method, path).requestBody).toBeUndefined();
    expect(JSON.stringify(DOCUMENT)).not.toMatch(NATIVE_LEAKAGE);
  });
});

describe('T159 Story 4 real booted route boundary', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AccountingModule],
      providers: [{ provide: APP_GUARD, useClass: BearerAuthGuard }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });

  it('registers exactly the established accounting controller surface plus the seven commissioned routes', () => {
    expect(controllerOperations()).toEqual(AUTHORIZED_RUNTIME);
  });

  it.each(STORY_FOUR_RUNTIME)(
    'dispatches unauthenticated %s through the real app and rejects before its handler',
    async (entry) => {
      const [method, template] = entry.split(' ');
      const concrete = template.replace(/:[^/]+/g, '11111111-1111-4111-8111-111111111111');
      const registered = controllerOperations().includes(entry);
      const status = await dispatchUnauthenticated(app, method, concrete);
      expect({ route: entry, registered, status }).toEqual({
        route: entry,
        registered: true,
        status: 401,
      });
    },
  );
});
