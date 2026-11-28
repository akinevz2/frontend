# The search grammar, live

The search in `get` is one token: `<filename>:<filecontent>` against a
directory target (the haystack). Omitting a part widens it — names only,
contents only, or a bare query that stages names first and contents
second. A scratch tree shows each shape; the `got:` banners ride stderr
(merged here for the record), the matches stay on stdout.

```console
kine @ WS-MINIFRIDGE :: /home/kine
> mkdir -p grammar-demo/src/lib grammar-demo/docs
> cd grammar-demo
> find .
.
./docs
./docs/notes.md
./README.md
./Makefile
./src
./src/Makefile
./src/lib
./src/lib/engine.c
```

Both parts: files named `Makefile` under `.`, grepped for `traversal` —
the grep runs WITHIN the located files only.

```console
kine @ WS-MINIFRIDGE :: /home/kine/grammar-demo
> get Makefile:traversal .
got: 'traversal' in files named 'Makefile' under .
./Makefile:3:traversal: needle
```

Filename part only: a locate, banner'd on stderr. Interactively the
matches hand themselves to `fzf` and the pick opens through the edit
chain; a piped caller (this transcript) gets them printed raw. No match
says so and skips the grep entirely.

```console
kine @ WS-MINIFRIDGE :: /home/kine/grammar-demo
> get Makefile: .
got: filenames matching Makefile under .
./Makefile
./src/Makefile
```

Content part only: a recursive grep with file:line numbers over the
whole haystack — every file type, every directory.

```console
kine @ WS-MINIFRIDGE :: /home/kine/grammar-demo
> get :needle .
got: contents matching needle in .
./docs/notes.md:1:found the needle in the haystack.
./README.md:2:a needle in the haystack, one file per hit.
./Makefile:3:traversal: needle
./Makefile:6:needle:
./Makefile:7:	@echo thread the needle
```

The first colon splits; everything after it is the content pattern,
colons included — `Makefile:needle:` searches files named `Makefile`
for the literal `needle:`.

```console
kine @ WS-MINIFRIDGE :: /home/kine/grammar-demo
> get Makefile:needle: .
got: 'needle:' in files named 'Makefile' under .
./Makefile:6:needle:
```

A bare query (no colon) stages: filenames first, contents second. A
typo'd name still greps — no file is named `engine`, so the contents
stage answers — while a real filename never floods stdout: the name
stage wins and prints just the path.

```console
kine @ WS-MINIFRIDGE :: /home/kine/grammar-demo
> get engine .
got: contents matching engine in .
./Makefile:1:all: engine.o
./src/lib/engine.c:3:// the engine drives the traversal
> get engine.c .
got: filenames matching engine.c under .
./src/lib/engine.c
```

The `::` rule: a token with a non-leading `::` stays a literal query, so
`std::vector` greps verbatim instead of splitting — and a leading colon
writes content that contains colons. Both spellings agree:

```console
kine @ WS-MINIFRIDGE :: /home/kine/grammar-demo
> get :std::vector .
got: contents matching std::vector in .
./src/lib/engine.c:5:    std::vector<char> tape;
> get std::vector .
got: contents matching std::vector in .
./src/lib/engine.c:5:    std::vector<char> tape;
```

And the old `-n`/`-c` mode switches are gone: `-n` now resolves as a
forced view of a file named `n`, fails loudly, and the failure teaches
the new grammar in one line.

```console
kine @ WS-MINIFRIDGE :: /home/kine/grammar-demo
> get -n
got: -n is gone — write '<filename>:' for a filename search, ':<text>' for a content search
```
