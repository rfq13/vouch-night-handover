import crypto from 'node:crypto';
import { generateHandover } from '../../lib/handoverService.ts';
import { ValidationError } from '../../lib/validation.ts';
import { GenerationError } from '../../lib/synthesizer.ts';
import { GenerationIntegrityError } from '../../lib/verifier.ts';
import { logStructured } from '../../lib/logger.ts';

export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const requestId = request.headers.get('x-request-id') ?? crypto.randomUUID();
  const startedAt = Date.now();

  let body: unknown;
  try {
    const rawText = await request.text();
    if (!rawText.trim()) {
      logStructured({
        level: 'warn',
        event: 'handover_bad_request',
        requestId,
        statusCode: 400,
        durationMs: Date.now() - startedAt,
        why: 'empty_request_body',
      });
      return Response.json(
        { error: 'Request body must be valid JSON.', requestId },
        { status: 400 },
      );
    }
    body = JSON.parse(rawText);
  } catch {
    logStructured({
      level: 'warn',
      event: 'handover_bad_request',
      requestId,
      statusCode: 400,
      durationMs: Date.now() - startedAt,
      why: 'malformed_json',
    });
    return Response.json(
      { error: 'Malformed JSON body.', requestId },
      { status: 400 },
    );
  }

  try {
    const handover = await generateHandover(body, { requestId });
    return Response.json(handover, {
      status: 200,
      headers: { 'x-request-id': requestId },
    });
  } catch (err) {
    if (err instanceof ValidationError) {
      logStructured({
        level: 'warn',
        event: 'handover_validation_error',
        requestId,
        statusCode: 400,
        durationMs: Date.now() - startedAt,
        why: err.message,
        details: err.details,
      });
      return Response.json(
        { error: err.message, details: err.details, requestId },
        { status: 400, headers: { 'x-request-id': requestId } },
      );
    }

    if (err instanceof GenerationError || err instanceof GenerationIntegrityError) {
      return Response.json(
        { error: err.message, reason: err.reason, requestId },
        { status: err.status, headers: { 'x-request-id': requestId } },
      );
    }

    const msg = err instanceof Error ? err.message : 'Unexpected server error';
    logStructured({
      level: 'error',
      event: 'handover_unexpected_error',
      requestId,
      statusCode: 500,
      durationMs: Date.now() - startedAt,
      why: msg,
    });
    return Response.json(
      { error: 'Internal handover generation error.', requestId },
      { status: 500, headers: { 'x-request-id': requestId } },
    );
  }
}

export async function GET(): Promise<Response> {
  return Response.json(
    {
      error: 'Method not allowed. Send a POST request with { hotel, events, proseText, morningDate }.',
    },
    { status: 405, headers: { Allow: 'POST' } },
  );
}
