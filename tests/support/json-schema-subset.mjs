import { isDeepStrictEqual } from 'node:util';

// Covers only the JSON Schema 2020-12 keywords used by the evaluation contracts. Unknown keywords
// throw so a contract change cannot silently bypass validation. `format` is annotation-only, as in
// the 2020-12 default vocabulary.
const supportedKeywords = new Set([
  '$id',
  '$schema',
  'additionalProperties',
  'allOf',
  'const',
  'else',
  'enum',
  'format',
  'if',
  'items',
  'maxItems',
  'minItems',
  'minLength',
  'minimum',
  'oneOf',
  'pattern',
  'properties',
  'required',
  'then',
  'title',
  'type',
]);

const instanceType = (value) => {
  if (value === null) {
    return 'null';
  }
  return Array.isArray(value) ? 'array' : typeof value;
};

const matchesType = (value, type) => {
  if (type === 'integer') {
    return Number.isInteger(value);
  }
  if (type === 'number') {
    return typeof value === 'number' && Number.isFinite(value);
  }
  return instanceType(value) === type;
};

const childPointer = (pointer, token) =>
  `${pointer}/${String(token).replaceAll('~', '~0').replaceAll('/', '~1')}`;

export const validateJsonSchema = (schema, instance, pointer = '') => {
  const errors = [];
  const fail = (message) => errors.push(`${pointer || '/'} ${message}`);

  for (const keyword of Object.keys(schema)) {
    if (!supportedKeywords.has(keyword)) {
      throw new Error(`Unsupported JSON Schema keyword "${keyword}" at ${pointer || '/'}.`);
    }
  }

  if (Object.hasOwn(schema, 'type')) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => matchesType(instance, type))) {
      fail(`must be ${types.join(' or ')}`);
      return errors;
    }
  }
  if (Object.hasOwn(schema, 'const') && !isDeepStrictEqual(instance, schema.const)) {
    fail(`must equal ${JSON.stringify(schema.const)}`);
  }
  if (
    Object.hasOwn(schema, 'enum') &&
    !schema.enum.some((candidate) => isDeepStrictEqual(instance, candidate))
  ) {
    fail(`must be one of ${JSON.stringify(schema.enum)}`);
  }

  if (typeof instance === 'string') {
    if (Object.hasOwn(schema, 'minLength') && [...instance].length < schema.minLength) {
      fail(`must have at least ${schema.minLength} characters`);
    }
    if (Object.hasOwn(schema, 'pattern') && !new RegExp(schema.pattern, 'u').test(instance)) {
      fail(`must match ${schema.pattern}`);
    }
  }

  if (typeof instance === 'number' && Object.hasOwn(schema, 'minimum')) {
    if (instance < schema.minimum) {
      fail(`must be at least ${schema.minimum}`);
    }
  }

  if (Array.isArray(instance)) {
    if (Object.hasOwn(schema, 'minItems') && instance.length < schema.minItems) {
      fail(`must have at least ${schema.minItems} items`);
    }
    if (Object.hasOwn(schema, 'maxItems') && instance.length > schema.maxItems) {
      fail(`must have at most ${schema.maxItems} items`);
    }
    if (Object.hasOwn(schema, 'items')) {
      instance.forEach((item, index) => {
        errors.push(...validateJsonSchema(schema.items, item, childPointer(pointer, index)));
      });
    }
  }

  if (instanceType(instance) === 'object') {
    for (const name of schema.required ?? []) {
      if (!Object.hasOwn(instance, name)) {
        fail(`must have required property "${name}"`);
      }
    }
    const properties = schema.properties ?? {};
    for (const [name, value] of Object.entries(instance)) {
      if (Object.hasOwn(properties, name)) {
        errors.push(...validateJsonSchema(properties[name], value, childPointer(pointer, name)));
      } else if (schema.additionalProperties === false) {
        fail(`must not have additional property "${name}"`);
      } else if (instanceType(schema.additionalProperties) === 'object') {
        errors.push(
          ...validateJsonSchema(schema.additionalProperties, value, childPointer(pointer, name)),
        );
      }
    }
  }

  for (const subschema of schema.allOf ?? []) {
    errors.push(...validateJsonSchema(subschema, instance, pointer));
  }
  if (Object.hasOwn(schema, 'oneOf')) {
    const matches = schema.oneOf.filter(
      (subschema) => validateJsonSchema(subschema, instance, pointer).length === 0,
    ).length;
    if (matches !== 1) {
      fail(`must match exactly one oneOf schema; matched ${matches}`);
    }
  }
  if (Object.hasOwn(schema, 'if')) {
    const branch =
      validateJsonSchema(schema.if, instance, pointer).length === 0 ? schema.then : schema.else;
    if (branch !== undefined) {
      errors.push(...validateJsonSchema(branch, instance, pointer));
    }
  }

  return errors;
};
