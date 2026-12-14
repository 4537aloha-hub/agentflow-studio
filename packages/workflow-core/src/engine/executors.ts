import {
  CONDITION_NODE_TYPE,
  END_NODE_TYPE,
  START_NODE_TYPE,
  TEMPLATE_NODE_TYPE,
} from '@agentflow/node-contracts';
import type { NodeConfig } from '@agentflow/node-contracts';
import type { JsonSchema, JsonValue } from '@agentflow/shared-types';
import { ExecutionError } from './types.js';
import type { NodeExecutor } from './types.js';
import { acceptsInput } from './values.js';
import type { RenderValue } from './values.js';

type Operator = NodeConfig<typeof CONDITION_NODE_TYPE>['operator'];
function invalidOperands(): never {
  throw new ExecutionError({ code: 'INVALID_OPERANDS', message: '条件运算符与操作数类型不兼容。' });
}

function isEmpty(value: JsonValue): boolean {
  if (value === null || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === 'object' && Object.keys(value).length === 0;
}

function compare(operator: Operator, left: JsonValue, right: JsonValue): boolean {
  switch (operator) {
    case 'is_empty':
      return isEmpty(left);
    case 'is_not_empty':
      return !isEmpty(left);
    case 'equals':
    case 'not_equals': {
      if (
        (left !== null && typeof left === 'object') ||
        (right !== null && typeof right === 'object')
      )
        return invalidOperands();
      return operator === 'equals' ? left === right : left !== right;
    }
    case 'greater_than':
    case 'less_than':
      if (typeof left !== 'number' || typeof right !== 'number') return invalidOperands();
      return operator === 'greater_than' ? left > right : left < right;
    case 'contains':
      if (typeof left !== 'string' || typeof right !== 'string') return invalidOperands();
      return left.includes(right);
  }
}

export const startExecutor: NodeExecutor<typeof START_NODE_TYPE, JsonSchema> = {
  type: START_NODE_TYPE,
  execute(schema, context) {
    if (!acceptsInput(context.workflowInput, schema)) {
      throw new ExecutionError({
        code: 'INVALID_INPUT',
        message: '运行输入的类型、必填字段或额外字段不符合工作流输入契约。',
      });
    }
    return { ports: { output: context.workflowInput } };
  },
};

export const templateExecutor: NodeExecutor<typeof TEMPLATE_NODE_TYPE, RenderValue> = {
  type: TEMPLATE_NODE_TYPE,
  execute(render, context) {
    return { ports: { output: { text: render(context) } } };
  },
};

export const conditionExecutor: NodeExecutor<
  typeof CONDITION_NODE_TYPE,
  {
    operator: Operator;
    left: RenderValue;
    right?: RenderValue;
  }
> = {
  type: CONDITION_NODE_TYPE,
  execute({ operator, left, right }, context) {
    const result = compare(operator, left(context), right?.(context) ?? null);
    return { ports: { [result ? 'true' : 'false']: { result } } };
  },
};

export const endExecutor: NodeExecutor<typeof END_NODE_TYPE, RenderValue | undefined> = {
  type: END_NODE_TYPE,
  execute(render, context) {
    const [first] = context.incoming;
    const result = render
      ? render(context)
      : first && context.incoming.length === 1
        ? first.value
        : Object.fromEntries(context.incoming.map(({ edgeId, value }) => [edgeId, value]));
    return { ports: {}, result };
  },
};
