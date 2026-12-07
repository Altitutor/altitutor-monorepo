import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { serveWithSentry } from '../_shared/sentry.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { determineCallRouting, type RoutingDecision } from './routing.ts';
import {
  parseFormEncoded,
  verifyTwilioSignature as verifySignature,
} from '../twilio-inbound/shared/security.ts';

async function verifyTwilioSignature(
  req: Request,
  bodyObj: Record<string, string>,
  rawBody: string
): Promise<{ ok: boolean; provided?: string; url?: string; tried?: string[] }> {
  const authToken = Deno.env.get('TWILIO_AUTH_TOKEN');
  const verifyEnabled =
    (Deno.env.get('TWILIO_VERIFY_SIGNATURE') ?? 'true') === 'true';
  const publicUrlOverride = Deno.env.get('TWILIO_PUBLIC_URL_VOICE_INBOUND');
  return await verifySignature(
    req,
    bodyObj,
    rawBody,
    authToken,
    verifyEnabled,
    publicUrlOverride
  );
}

/**
 * Escape XML special characters for TwiML
 */
function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Generate TwiML XML response for call handling
 */
function generateTwiML(decision: RoutingDecision): string {
  const parts: string[] = ['<?xml version="1.0" encoding="UTF-8"?>', '<Response>'];
  
  if (decision.say) {
    parts.push(`<Say voice="alice">${escapeXml(decision.say)}</Say>`);
  }
  
  if (decision.play) {
    parts.push(`<Play>${escapeXml(decision.play)}</Play>`);
  }
  
  if (decision.dial) {
    // Use <Dial> to forward call
    // answerOnBridge="true" waits until the forwarded party answers before connecting audio
    // This improves audio quality and prevents crackling/distortion
    // If callerId is omitted, Twilio preserves the original caller's number
    const dialAttrs: string[] = ['answerOnBridge="true"'];
    if (decision.callerId) {
      dialAttrs.push(`callerId="${escapeXml(decision.callerId)}"`);
    }
    const dialTag = `<Dial ${dialAttrs.join(' ')}>`;
    parts.push(`${dialTag}${escapeXml(decision.dial)}</Dial>`);
  }
  
  parts.push('</Response>');
  return parts.join('\n');
}

serveWithSentry('twilio-voice-inbound', async (req: Request, sentry) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    const acrh = req.headers.get('access-control-request-headers') || '';
    const requestHeaders = (acrh || 'content-type, x-twilio-signature').toLowerCase();
    return new Response('ok', {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': requestHeaders,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Max-Age': '86400',
      },
    });
  }

  try {
    const contentType = req.headers.get('content-type') || '';
    const raw = await req.text();
    const body = contentType.includes('application/x-www-form-urlencoded')
      ? parseFormEncoded(raw)
      : raw
        ? JSON.parse(raw)
        : {};

    // Verify Twilio signature
    const sig = await verifyTwilioSignature(req, body as Record<string, string>, raw);
    if (!sig.ok) {
      console.error('[twilio-voice-inbound] Signature verification failed', {
        provided: sig.provided,
        url: sig.url,
        tried: sig.tried,
        hasAuthToken: !!Deno.env.get('TWILIO_AUTH_TOKEN'),
        verifyEnabled: (Deno.env.get('TWILIO_VERIFY_SIGNATURE') ?? 'true') === 'true',
      });
      return new Response(
        JSON.stringify({ error: 'invalid signature' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Extract call information
    const from = body.From as string;
    const to = body.To as string;
    const callSid = body.CallSid as string;

    if (!from || !to) {
      return new Response(
        JSON.stringify({ error: 'missing from/to' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    console.log('[twilio-voice-inbound] Incoming call', {
      from,
      to,
      callSid,
    });

    // Initialize Supabase client
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false },
    });

    // Determine routing
    const routing = await determineCallRouting(supabase, to);

    // Generate TwiML response
    const twiml = generateTwiML(routing);

    console.log('[twilio-voice-inbound] Routing decision', {
      to,
      from,
      routing: {
        ...routing,
        dial: routing.dial ? '***' : undefined, // Don't log full phone numbers
      },
    });

    // Return TwiML response
    return new Response(twiml, {
      status: 200,
      headers: {
        'Content-Type': 'text/xml',
        'Cache-Control': 'no-cache',
      },
    });
  } catch (e: unknown) {
    sentry.captureException(e);
    const msg = e instanceof Error ? e.message : String(e);
    console.error('[twilio-voice-inbound] Error', e);
    return new Response(
      JSON.stringify({ error: msg || 'unknown error' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
});
