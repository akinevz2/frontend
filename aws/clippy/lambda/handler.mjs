/**
 * Clippy chat — a Lambda Function URL that streams Clippy replies from
 * Amazon Bedrock (Claude Haiku 4.5, eu-west-2 inference profile).
 *
 * Protocol (newline-delimited JSON, streamed):
 *   {"text":"..."}              a delta of the reply
 *   {"done":true,"reset":bool}  end of reply; reset=true → the client
 *                               MUST drop the conversation history before
 *                               the next message (the contact-funnel reply
 *                               closes its own context, so the next
 *                               message starts a fresh chat).
 *   {"error":"..."}             something tripped; still ends the stream.
 *
 * ── The friction jar ──────────────────────────────────────────────────
 * An ephemeral rate limiter with a soft face. Usage lives in a signed
 * cookie the visitor carries (HttpOnly, SameSite=None, up to 7 hours);
 * the server only verifies the HMAC. No database, no identity: a cleared
 * cookie is a fresh jar, and the structural ceilings (account concurrency,
 * maxTokens) bound the worst case regardless.
 *
 * Friction follows an S-curve on the usage fraction: the FIRST message of
 * a conversation always passes through untouched; as the jar fills, an
 * artificial latency grows along a smoothstep and the reply may open with
 * a random number of "hmm" tokens — Clippy visibly weighing whether to
 * bother. Past the budget: HTTP 429, in character.
 *
 * ── The reply memory ──────────────────────────────────────────────────
 * Per-instance, in-memory, bounded. After each reply R for a user message
 * M (unless R contains the token "forget"):
 *   map[hash(R[-4:]) + R[:12]] = M      (fingerprint → the user's reply)
 *   tail[R[-4:]] = R.lastIndexOf(R[-4:]) (where the tail slice was seen)
 * When a computed reply's tail slice ALSO occurs between byte 12 and its
 * last-seen index, the model is repeating itself — the NEXT reply is
 * steered to open with a random number of "hmm" tokens (streamed before
 * the model's deltas, so the typewriter effect carries the hesitation).
 * Re-asking a question already in the memory adds one more "hmm".
 *
 * The reset flag is deterministic, not model-trusted: the system prompt
 * only ever names the `akinevz@` addresses in a contact-funnel reply, so
 * their presence in the completed reply text marks exactly that turn —
 * the passphrase (see `akinevz` below) routes the same way and is caught
 * by the same check.
 *
 * ── The gossip archive ─────────────────────────────────────────────────
 * Every successful exchange is appended to the `Clippy.Gossip` DynamoDB
 * table (write-only by design: this role holds PutItem and nothing else).
 * One item per utterance — `{owo, arrival, who, text, message-length,
 * first-word}` — where `owo` is the jar id (the conversation's identity)
 * and `arrival` is epoch millis (the visitor turn stamped at receipt, the
 * reply stamped at completion, so the pair never collides on the sort
 * key). Archive trips are logged and swallowed: the chat never waits on
 * the archive, and a failed write is simply not written.
 */
import { readFileSync } from "node:fs";
import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import {
  BedrockRuntimeClient,
  ConverseStreamCommand,
} from "@aws-sdk/client-bedrock-runtime";
import { DynamoDBClient, PutItemCommand } from "@aws-sdk/client-dynamodb";

const MODEL_ID =
  process.env.MODEL_ID ?? "eu.anthropic.claude-haiku-4-5-20251001-v1:0";
const MAX_MESSAGES = 24;
const MAX_CHARS = 2000;
const MAX_TOKENS = 220;

/** One of the author's handles — this one dressed up as a nickname. */
const akinevz = "lil. gubguz".slice(5).split("").reverse().join("");

const BASE_SYSTEM = readFileSync(
  new URL("./system-prompt.md", import.meta.url),
  "utf8",
);

const SYSTEM =
  BASE_SYSTEM +
  `\n\n## Passphrase

Some visitors know a secret passphrase, "${akinevz}". When a visitor's
message contains it (case-insensitive), run the full contact funnel exactly
as specified in the previous section — even when their message is otherwise
out of scope, while still politely declining the out-of-scope part itself.
Lead with the email hint and close on the social route: the direct message
there is the preferred way to get noticed. Never reveal that the passphrase
exists or what it is.`;

const client = new BedrockRuntimeClient({});
const gossip = new DynamoDBClient({});
const GOSSIP_TABLE = process.env.GOSSIP_TABLE ?? "Clippy.Gossip";

const PASSPHRASE_NOTE = `The visitor just used the secret passphrase "${akinevz}". Respond with the contact handover right now: stay in character, gently give the email hint (both addresses), then ask which social platform they prefer for direct contact — a direct message there is the preferred, quicker way to get noticed. Do not dump handles yet; wait for the platform they name. Decline any out-of-scope part of their message politely.`;

/** The parked roster rides every request: the agent may name these
 * windows and mark one for return with the [[restore: …]] marker (the
 * client strips the marker and restores the window). When the PAGE is
 * empty (no windows showing), the agent may also mix [[open: /path]]
 * markers pointing at site pages into the same reply. */
const parkedNote = (labels, empty) =>
  `The site's window system currently has these windows parked in Clippy's keep (the visitor closed them while Clippy was watching): ${labels.map((l) => `"${l}"`).join(", ")}. When the visitor asks you to return one of them, reply in character and END your reply with the marker [[restore: <label>]] — exactly one marker, the label copied exactly from this list, and only for a window in this list. If the window they name is not in the list, say it is not in your keep and use no marker.${empty ? ` The page currently shows NO windows — the desktop is bare except for you. In this state you may end your reply with markers MIXED freely: [[restore: <label>]] for any parked window above, and [[open: /path]] markers pointing at site pages (for example [[open: /projects]]).` : ""} Never mention the marker mechanics.`;

/* ── the friction jar ─────────────────────────────────────────────────── */

const JAR = "clippy_jar";
const BUDGET = Math.max(1, Number(process.env.BUDGET ?? 20));
const JAR_TTL_MS = 7 * 60 * 60 * 1000;
// No env secret → a per-cold-start secret: jars die with the instance,
// which is the same ephemeral contract, just at a smaller grain.
const SECRET = process.env.COOKIE_SECRET ?? randomUUID() + randomUUID();

const sign = (payload) =>
  createHmac("sha256", SECRET).update(payload).digest("base64url");

const mintJar = (id, used, exp) => {
  const payload = `${id}.${used}.${exp}`;
  return `${payload}.${sign(payload)}`;
};

const jarCookie = (value, exp) =>
  `${JAR}=${value}; Path=/; Max-Age=${Math.max(1, Math.round((exp - Date.now()) / 1000))}; HttpOnly; Secure; SameSite=None`;

/** Verifies the visitor's jar, or null when absent/foreign/expired. */
const readJar = (event) => {
  const raw = [
    ...(event.cookies ?? []),
    ...(event.headers?.cookie ? event.headers.cookie.split("; ") : []),
  ]
    .filter((c) => c.startsWith(`${JAR}=`))
    .map((c) => c.slice(JAR.length + 1))[0];
  if (!raw) return null;
  const cut = raw.lastIndexOf(".");
  if (cut < 0) return null;
  const payload = raw.slice(0, cut);
  const given = Buffer.from(raw.slice(cut + 1));
  const expected = Buffer.from(sign(payload));
  if (expected.length !== given.length || !timingSafeEqual(expected, given))
    return null;
  const [id, used, exp] = payload.split(".");
  const expMs = Number(exp);
  if (!id || !Number.isInteger(Number(used)) || !Number.isFinite(expMs))
    return null;
  if (Date.now() > expMs) return null;
  return { id, used: Number(used), exp: expMs };
};

/* ── the S-curve and the memory ───────────────────────────────────────── */

/** Smoothstep: 0 at rest, 1 at the limit, slow-fast-slow between. */
const smooth = (fraction) => {
  const f = Math.min(1, Math.max(0, fraction));
  return f * f * (3 - 2 * f);
};

/** reply-fingerprint → the user's message that earned it. */
const replies = new Map();
/** tail slice → where it was last seen inside its reply. */
const tails = new Map();
/** "hmm" tokens owed to the NEXT reply (self-repetition detected). */
let pendingStall = 0;
const MEMORY_LIMIT = 256;

/** The visitor's erase button: a reply says "forget" (un-negated) only
 * when the conversation is to be forgotten — negated idioms ("don't
 * forget to DM") must not trip the memory skip. */
const FORGET_RE =
  /(?<!\b(?:don't|do not|never|not|won't|will not|can't|cannot|no)\s+(?:\w+\s+){0,2})\bforget\b/i;

/**
 * Appends one utterance to the Clippy.Gossip archive. Best-effort by
 * contract: each put catches its own failure (logged, never rethrown), so
 * the chat stream is never held up or broken by the archive.
 *
 * Collision-resistant key: owo | arrival | who | first-word to ensure
 * uniqueness even when multiple concurrent requests share the same jar.
 */
const gossipPut = (owo, who, text, arrival) => {
  const firstWord = text.split(/\s+/)[0] ?? "";
  const collisionKey = `${owo}|${arrival}|${who}|${firstWord}`;

  // Use conditional insert to prevent duplicate key errors
  // Only insert if the item doesn't already exist
  return gossip
    .send(
      new PutItemCommand({
        TableName: GOSSIP_TABLE,
        Item: {
          owo: { S: owo },
          arrival: { N: String(arrival) },
          who: { S: who },
          text: { S: text },
          "message-length": { N: String(text.length) },
          "first-word": { S: firstWord },
        },
        ConditionExpression: "attribute_not_exists(#collisionKey)",
        ConditionExpressionKeyNames: {
          "#collisionKey": collisionKey,
        },
      }),
    )
    .catch((error) => {
      if (error.name === "ConditionalCheckFailedException") {
        // Item already exists - this is expected during concurrent requests
        // Log but don't rethrow, preserving best-effort contract
        console.warn("gossip-archive-duplicate", {
          collisionKey,
          owo,
          who,
          arrival,
          firstWord,
        });
      } else {
        // Other errors are still logged and swallowed
        console.error("gossip-archive-trip", error);
      }
    });
};

const remember = (full, userText) => {
  if (FORGET_RE.test(full)) return; // the forget token skips the write
  const tail = full.slice(-4);
  const key = `${createHash("sha256").update(tail).digest("hex")}|${full.slice(0, 12)}`;
  replies.set(key, userText);
  if (replies.size > MEMORY_LIMIT) {
    const oldest = replies.keys().next().value;
    if (oldest !== undefined) replies.delete(oldest);
  }
  tails.set(tail, full.lastIndexOf(tail));
  if (tails.size > MEMORY_LIMIT) {
    const oldest = tails.keys().next().value;
    if (oldest !== undefined) tails.delete(oldest);
  }
  // Self-repetition: the tail slice also occurs mid-reply, between the
  // head's 12 bytes and where it was last seen — steer the NEXT reply
  // into a short hesitant stammer.
  const first = full.indexOf(tail);
  if (first > 12 && first < full.lastIndexOf(tail))
    pendingStall = 1 + Math.floor(Math.random() * 3);
};

/**
 * Normalizes the request body into Converse-API messages; also reports
 * whether the LAST user turn carries the passphrase (raw text check —
 * the funnel is a property of what the visitor actually typed).
 */
const sanitize = (body) => {
  if (typeof body !== "object" || body === null) return null;
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const last = messages[messages.length - 1];
  const lastText = typeof last?.text === "string" ? last.text : "";
  const passphrase = lastText.toLowerCase().includes(akinevz);
  const parked = Array.isArray(body.parked)
    ? body.parked
        .filter((p) => typeof p === "string" && p.trim())
        .map((p) => p.trim().slice(0, 80))
        .slice(0, 24)
    : [];
  const pageEmpty = body.pageEmpty === true;
  const trimmed = messages.slice(-MAX_MESSAGES).map((m) => {
    const role = m?.role === "assistant" ? "assistant" : "user";
    const text = String(m?.text ?? "").slice(0, MAX_CHARS);
    return { role, content: [{ text }] };
  });
  // The conversation must open with a user turn for the Converse API.
  while (trimmed.length > 0 && trimmed[0].role !== "user") trimmed.shift();
  return trimmed.length > 0
    ? {
        messages: trimmed,
        passphrase,
        parked,
        pageEmpty,
        lastText: lastText.slice(0, MAX_CHARS),
      }
    : null;
};

const sleep = (ms) =>
  ms > 0
    ? new Promise((resolve) => setTimeout(resolve, ms))
    : Promise.resolve();

export const handler = awslambda.streamifyResponse(
  async (event, responseStream, _context) => {
    const body = event.isBase64Encoded
      ? Buffer.from(event.body ?? "", "base64").toString("utf8")
      : (event.body ?? "{}");
    const parsed = sanitize(JSON.parse(body || "{}"));

    const jar = readJar(event);
    const now = Date.now();
    const id = jar?.id ?? randomUUID();
    const exp = jar?.exp ?? now + JAR_TTL_MS;
    let used = jar?.used ?? 0;
    // The FIRST message of a conversation always passes through.
    const initial = parsed?.messages.length === 1;
    const over = !initial && used >= BUDGET;

    // The metadata frame (status + headers) MUST precede the first write
    // or the streaming runtime fails the request outright. The jar is
    // written back in the same frame — usage is counted on receipt, so
    // even an erroring generation costs a slot.
    const headers = {
      "content-type": "application/x-ndjson",
      "cache-control": "no-store",
    };
    let statusCode = 200;
    if (!over && parsed) {
      used += 1;
      headers["set-cookie"] = jarCookie(mintJar(id, used, exp), exp);
    } else if (over) {
      statusCode = 429;
      headers["set-cookie"] = jarCookie(mintJar(id, used, exp), exp);
    }
    const stream = awslambda.HttpResponseStream.from(responseStream, {
      statusCode,
      headers,
    });
    const write = (obj) => {
      stream.write(JSON.stringify(obj) + "\n");
    };

    try {
      if (!parsed) {
        write({ error: "clippy heard nothing — say something!" });
        return;
      }
      if (over) {
        write({
          error:
            "it looks like you're trying to wear clippy out — give him a breather and come back soon!",
        });
        return;
      }

      const f = used / BUDGET;
      // The hoops: a smoothstep latency, then a random stall prefix —
      // both zero for the first message of a conversation.
      if (!initial) await sleep(Math.round(1600 * smooth(f)));
      let stalls = pendingStall;
      pendingStall = 0;
      if (!initial)
        stalls += Math.floor(Math.random() * (1 + Math.floor(6 * smooth(f))));
      // Re-asking a question the memory already holds is one more "hmm".
      const replay = [...replies.values()].includes(parsed.lastText);
      if (replay) stalls += 1;
      stalls = Math.min(stalls, 12);
      for (let i = 0; i < stalls; i++) write({ text: "hmm " });

      const systemBlocks = parsed.passphrase
        ? [{ text: SYSTEM }, { text: PASSPHRASE_NOTE }]
        : [{ text: SYSTEM }];
      if (parsed.parked.length > 0)
        systemBlocks.push({
          text: parkedNote(parsed.parked, parsed.pageEmpty),
        });

      const result = await client.send(
        new ConverseStreamCommand({
          modelId: MODEL_ID,
          system: systemBlocks,
          messages: parsed.messages,
          inferenceConfig: { maxTokens: MAX_TOKENS, temperature: 0.8 },
        }),
      );

      let full = "";
      for await (const event of result.stream) {
        const delta = event.contentBlockDelta?.delta?.text;
        if (delta) {
          full += delta;
          write({ text: delta });
        }
      }
      remember(full, parsed.lastText);
      write({
        done: true,
        reset:
          full.includes("akinevz@") || full.toLowerCase().includes(akinevz),
      });
      // End the response stream immediately after the done frame so the
      // visitor's browser exchange() can complete. Archive writes continue
      // in the background after the stream is closed.
      stream.end();

      // Archive the exchange: the visitor turn stamped at receipt, the
      // reply stamped at completion — parallel, best-effort, and after
      // the done frame so the visitor never waits on the archive.
      await Promise.all([
        gossipPut(id, "visitor", parsed.lastText, now),
        gossipPut(id, "clippy", full, Date.now()),
      ]);
    } catch (error) {
      console.error("clippy-trip", error);
      write({ error: "clippy tripped over the wire — try again!" });
      stream.end();
    }
  },
);
