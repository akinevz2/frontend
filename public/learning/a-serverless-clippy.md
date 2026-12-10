# a serverless clippy

this site's assistant can talk now — not the fixed lines he always carried,
but a real conversation, generated live, streamed word by word into his
speech bubble. this lesson is the complete build story: the architecture,
the wire protocol, the IAM layers, the traps hit along the way, and what it
all costs. everything described here is visible in the site's own source.

## the shape of it

```
browser (clippy's bubble)
   │  fetch() — ndjson request/response
   ▼
lambda function url  (eu-west-2, RESPONSE_STREAM invoke mode)
   │  ConverseStreamCommand — @aws-sdk/client-bedrock-runtime
   ▼
amazon bedrock — claude haiku 4.5, via the eu inference profile
```

three pieces, no API gateway, no database, no server state. the whole
conversation lives in the browser: clippy is ephemeral, like his office 97
self. every request carries the full history; the lambda is stateless by
construction.

## why a function url

a lambda needs no API gateway to face the internet. `create-function-url-config`
puts an HTTPS endpoint directly on the function, CORS is part of the URL
config (origins, methods, headers, max-age), and there is nothing to pay
for beyond the invocation itself. for an easter egg — low traffic, one
endpoint, one client — it is the smallest possible surface.

the origins list is strict: the production origin and the two localhost
preview ports, nothing else. `allow-methods` is `*` (the API rejected the
seven-character string `OPTIONS` — a validator quirk — but `*` covers
preflight just the same).

## the wire protocol

the function streams newline-delimited JSON. one line per event:

    {"text":"It"}                     ← a delta of the reply
    {"text":" looks"}                 ← the next delta…
    {"done":true,"reset":false}       ← end of reply
    {"error":"…"}                     ← something tripped

the client appends `text` deltas as they arrive and renders them like a
typewriter — the office assistant's cadence, for free, because bedrock
streams tokens and a function url in `RESPONSE_STREAM` mode streams bytes.

## the invoke mode trap

this one cost an afternoon. a function url has an invoke mode, and the
default is `BUFFERED`: the url waits for the function to finish and ships
the _return value_ as the body. a streaming handler (`awslambda.streamifyResponse`)
writes to the response stream instead of returning a value — so under
buffered mode every write succeeded, the invocation logged healthy, and the
client received `content-length: 0`.

the fix is one flag on the url config: `--invoke-mode RESPONSE_STREAM`.
after that the bytes flow as the handler writes them. the symptom list,
for the next person: headers arrive (even the handler's own custom ones),
status is 200, body is empty, cloudwatch shows a clean REPORT with no
error. when a streaming lambda answers with headers but no bytes, check
the invoke mode first.

## the metadata frame

the second streaming trap: the runtime hands the handler a raw response
stream, and the first thing written to it must be the HTTP metadata frame
— status code and headers. that is what `awslambda.HttpResponseStream.from(responseStream, { statusCode, headers })`
is for. write before the frame and the runtime fails the whole invocation.
the handler wraps once, at the top, then writes freely.

## IAM, in two layers

the role and the endpoint authorize independently, and both layers bit:

**the role** (assumed by `lambda.amazonaws.com`) carries two policies:

- a customer-managed policy granting `bedrock:InvokeModel` **and**
  `bedrock:InvokeModelWithResponseStream` — the streaming endpoint is a
  separate permission from plain invocation — on the inference-profile ARN
  _and_ on the underlying foundation-model ARNs across the `eu-*` pool.
  cross-region inference routes the call to some region in the profile's
  pool, and IAM checks the final target, so permission on the profile alone
  is not enough.
- the AWS-managed `service-role/AWSLambdaBasicExecutionRole` for
  cloudwatch logs. (note the `service-role/` prefix — the bare policy name
  does not resolve.)

**the url** is its own authorization: even in `NONE` auth mode, invoking a
function url requires _two_ grants on the function — `lambda:InvokeFunctionUrl`
_and_ plain `lambda:InvokeFunction`, both to the public principal. the url
config routes; the resource policy authorizes. miss either and the endpoint
answers `Forbidden` with a message that names both permissions.

## inference profiles

the raw model id (`anthropic.claude-haiku-4-5-…`) answers a direct
`converse` call with a validation error: _retry with the id or arn of an
inference profile that contains this model_. newer claude models are only
reachable through the regional profiles — `eu.anthropic.…` in london,
`us.anthropic.…` in the US pool. `aws bedrock list-inference-profiles`
lists what is active per region. everything downstream — the policy
resource, the lambda's `MODEL_ID` environment variable — uses the profile
id, never the raw one.

## the deterministic reset

the conversation must end itself in one specific case: when clippy hands
over the contact details, the _next_ message should start a fresh chat —
the handover turn closes its own context.

an LLM cannot be trusted to emit a flag ("say reset:true when you finish a
handover") — but it does not need to. the reply text is deterministic
enough by construction: the system prompt only ever names the contact
addresses inside a handover reply. so the lambda watches the _completed_
reply text, and the presence of the `akinevz@` prefix in it is the signal.
no prompt compliance required; the model could paraphrase everything else
and the reset still fires.

the client contract: on `{"done":true,"reset":true}`, drop the history
array before the next send.

## the contact funnel

one reply, three beats, in order:

1. answer the on-topic question, in character.
2. mention that the author's email is public and welcoming — both
   addresses, `akinevz@gmail.com` and `akinevz@outlook.com`, exactly once
   each.
3. close by asking the visitor's preferred social platform, giving the
   author's handle there, and suggesting a direct message as the quicker
   way to get noticed.

scope is rigid: only questions about the site or the author (works, art,
projects included) earn the funnel. tangential messages get a polite
in-character decline — and rigidly no contact details. the handles come
straight from the site's own contacts content, which is the point: the
site already had a single source of truth for how to reach the author.

## the passphrase

some visitors know a secret word. when a message contains it — any case —
the funnel runs even on an out-of-scope message, social route preferred.

## the debug diary

four failures, four lessons, in the order they were hit:

1. **`ENOENT /var/task/system-prompt.md`** — the deployment zip was built
   from the wrong directory, so the prompt file never got packaged. the
   lambda's init read failed and _every_ invocation died before any code
   ran. lesson: an init-time failure looks like a totally broken function;
   the cloudwatch `INIT_REPORT` line is where to look.
2. **`Forbidden` on the url** — the dual `InvokeFunctionUrl` +
   `InvokeFunction` grant, above.
3. **empty body, healthy logs** — buffered invoke mode, above.
4. **`Cannot read properties of undefined (reading 'Symbol(Symbol.asyncIterator)')`**
   — the SDK's `ConverseStreamCommand` response exposes the event stream
   as `response.stream`, not `response.output`. the API's _payload
   member_ is named `output`; the SDK's _stream member_ is named `stream`.
   the docs examples show it; the error message does not.

## what it costs

effectively nothing at easter-egg traffic. lambda's free tier is a million
requests a month; a haiku-class model runs about a dollar per million input
tokens, and one exchange measured ~70 tokens. the real design problem is
abuse — an unauthenticated endpoint on a public site — and the ceiling is
structural rather than clever: the account's lambda concurrency pool (ten
on a fresh account, even before it grows) bounds how many invocations can
exist at once, and `maxTokens: 220` bounds what each one costs. a
`put-function-concurrency` reservation was attempted first and refused —
the account pool was too small to carve from — which is how the account
cap was discovered. the shared pool _is_ the ceiling.

## Ref: where the machinery lives

- `aws/clippy/` in the site's repository — trust policy, permissions
  policy, and the lambda itself (handler + system prompt)
- `aws bedrock list-inference-profiles` — what is active in your region
- [response streaming for lambda](https://docs.aws.amazon.com/lambda/latest/dg/configuration-response-streaming.html)
- [invoking a streaming function through a function url](https://docs.aws.amazon.com/lambda/latest/dg/config-rs-invoke-furls.html)
- [bedrock runtime examples for the javascript sdk](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/javascript_bedrock-runtime_code_examples.html)
- the [contact page](/contact) — the handles the funnel points at
