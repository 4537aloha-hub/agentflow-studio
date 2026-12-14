ALTER TABLE "RunEvent"
  DROP CONSTRAINT "RunEvent_type_check",
  ADD CONSTRAINT "RunEvent_type_check" CHECK ("type" IN (
    'run.queued',
    'run.started',
    'run.cancel_requested',
    'node.started',
    'node.delta',
    'node.completed',
    'node.failed',
    'node.skipped',
    'node.canceled',
    'approval.required',
    'run.completed',
    'run.failed',
    'run.canceled',
    'agent.step.started',
    'agent.step.completed',
    'agent.step.failed'
  ));
