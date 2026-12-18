# Code Archaeologist Report — hono

- **Analyzed at:** 2026-01-01T00:00:00.000Z
- **Git history available:** yes
- **Call resolution policy:** Call edges are created only when a callee resolves via the TypeScript TypeChecker or an explicit local/imported symbol binding. Unresolved calls are split into external/built-in calls (stdlib globals, Node built-ins, or external packages) and dynamic/unresolved calls (e.g., Express app[method], prototype mixins, middleware callbacks, or untyped parameter methods); prefer file-level impact for dynamic CommonJS repositories.
- **Git mining policy:** Single-pass git log (--numstat -M --no-merges --use-mailmap); merge commits are excluded so multi-branch merges do not inflate churn or co-change pairs; commits touching >20 graph files are excluded from co-change pairing. (skipped bulk commits: 16)

## Summary Metrics

| Metric | Value |
| :--- | ---: |
| Source/test/example/config files | 399 |
| Extracted symbols | 996 |
| Resolved import edges | 1164 |
| Resolved call edges | 11556 |
| Unresolved calls (external/built-in) | 9223 |
| Unresolved calls (dynamic/unresolved) | 23844 |
| Unresolved imports | 157 |
| Excluded package-entry exports | 489 |
| Runtime cycle SCCs | 3 |
| Type-only cycle SCCs | 5 |
| Total findings | 181 |
| Warnings | 1 |

### Findings by Kind

| Kind | Count |
| :--- | ---: |
| circular-dependency | 8 |
| hotspot | 20 |
| hidden-coupling | 6 |
| unused-export | 133 |
| high-complexity | 14 |

## Top Hotspots (Churn × Complexity)

| File | Commits | Churn | Complexity | Score |
| :--- | ---: | ---: | ---: | ---: |
| `src/jsx/dom/render.ts` | 52 | 2003 | 241 | 482723 |
| `src/context.ts` | 242 | 4798 | 44 | 211112 |
| `src/jsx/base.ts` | 43 | 1005 | 113 | 113565 |
| `src/router/trie-router/node.ts` | 67 | 1640 | 51 | 83640 |
| `src/utils/url.ts` | 82 | 1261 | 64 | 80704 |
| `src/router/reg-exp-router/router.ts` | 51 | 2560 | 27 | 69120 |
| `src/utils/jwt/jwt.ts` | 38 | 1040 | 66 | 68640 |
| `src/hono-base.ts` | 115 | 2423 | 25 | 60575 |
| `src/validator/validator.ts` | 81 | 2577 | 22 | 56694 |
| `adapters/aws-lambda/src/handler.ts` | 6 | 711 | 71 | 50481 |

## Top Hidden Co-Change Coupling Pairs

_Non-sibling cross-module pairs are ranked ahead of `sibling-pattern` parallel implementations (same filename in sibling folders)._

| File A | File B | Pattern | Shared Commits | Jaccard | Folder Distance |
| :--- | :--- | :--- | ---: | ---: | ---: |
| `src/jsx/dom/index.ts` | `src/jsx/index.ts` | cross-module | 10 | 0.179 | 1 |
| `src/middleware/basic-auth/index.ts` | `src/middleware/bearer-auth/index.ts` | sibling-pattern | 12 | 0.194 | 2 |
| `src/router/linear-router/router.ts` | `src/router/pattern-router/router.ts` | sibling-pattern | 10 | 0.238 | 2 |
| `src/middleware/logger/index.ts` | `src/middleware/powered-by/index.ts` | sibling-pattern | 7 | 0.171 | 2 |
| `adapters/aws-lambda/src/handler.ts` | `adapters/lambda-edge/src/handler.ts` | sibling-pattern | 3 | 0.375 | 4 |
| `src/router/smart-router/router.ts` | `src/router/trie-router/router.ts` | sibling-pattern | 3 | 0.150 | 2 |

## Findings (Evidence-First)

### Circular Dependencies (8)

#### [CONFIRMED] Runtime import cycle exists across 4 source files (4 cycles in SCC): src/jsx/base.ts -> src/jsx/context.ts -> src/jsx/base.ts
- **ID:** `cycle:runtime:src/jsx/base.ts|src/jsx/context.ts|src/jsx/dom/context.ts|src/jsx/intrinsic-element/components.ts`
- **Confidence rationale:** Confirmed by static import resolution across runtime import/require edges. Whether this cycle causes initialization-order bugs or tight coupling is a possible architectural concern depending on runtime evaluation order.
- **[code]** `src/jsx/base.ts:10-10` — `import {`
- **[code]** `src/jsx/context.ts:4-4` — `import { isUntrustedObject, JSXFragmentNode, renderChildren, renderUntrustedObject } from './base'`

#### [CONFIRMED] Runtime import cycle exists across 2 source files (1 cycle in SCC): src/jsx/components.ts -> src/jsx/streaming.ts -> src/jsx/components.ts
- **ID:** `cycle:runtime:src/jsx/components.ts|src/jsx/streaming.ts`
- **Confidence rationale:** Confirmed by static import resolution across runtime import/require edges. Whether this cycle causes initialization-order bugs or tight coupling is a possible architectural concern depending on runtime evaluation order.
- **[code]** `src/jsx/components.ts:10-10` — `import { StreamingContext } from './streaming'`
- **[code]** `src/jsx/streaming.ts:11-11` — `import { childrenToString } from './components'`

#### [CONFIRMED] Runtime import cycle exists across 2 source files (1 cycle in SCC): src/jsx/dom/render.ts -> src/jsx/hooks/index.ts -> src/jsx/dom/render.ts
- **ID:** `cycle:runtime:src/jsx/dom/render.ts|src/jsx/hooks/index.ts`
- **Confidence rationale:** Confirmed by static import resolution across runtime import/require edges. Whether this cycle causes initialization-order bugs or tight coupling is a possible architectural concern depending on runtime evaluation order.
- **[code]** `src/jsx/dom/render.ts:16-16` — `import { STASH_EFFECT } from '../hooks'`
- **[code]** `src/jsx/hooks/index.ts:3-3` — `import { buildDataStack, update } from '../dom/render'`

#### [CONFIRMED] Type-only import cycle exists across 6 source files (9 cycles in SCC, [type-only]): src/context.ts -> src/types.ts -> src/context.ts
- **ID:** `cycle:type-only:src/compose.ts|src/context.ts|src/hono-base.ts|src/request.ts|src/types.ts|src/utils/body.ts`
- **Confidence rationale:** Confirmed static cycle using import type / export type on at least one edge. Because TypeScript erases type-only imports at compile time, runtime impact is absent and maintainability risk is possible only if switched to value imports.
- **[code]** `src/context.ts:3-3` — `import type {`
- **[code]** `src/types.ts:7-7` — `import type { Context } from './context'`

#### [CONFIRMED] Type-only import cycle exists across 2 source files (1 cycle in SCC, [type-only]): src/helper/ssg/plugins.ts -> src/helper/ssg/ssg.ts -> src/helper/ssg/plugins.ts
- **ID:** `cycle:type-only:src/helper/ssg/plugins.ts|src/helper/ssg/ssg.ts`
- **Confidence rationale:** Confirmed static cycle using import type / export type on at least one edge. Because TypeScript erases type-only imports at compile time, runtime impact is absent and maintainability risk is possible only if switched to value imports.
- **[code]** `src/helper/ssg/plugins.ts:2-2` — `import type { SSGPlugin } from './ssg'`
- **[code]** `src/helper/ssg/ssg.ts:8-8` — `import { defaultPlugin } from './plugins'`

#### [CONFIRMED] Type-only import cycle exists across 9 source files (15 cycles in SCC, [type-only]): src/jsx/base.ts -> src/jsx/intrinsic-element/common.ts -> src/jsx/base.ts
- **ID:** `cycle:type-only:src/jsx/base.ts|src/jsx/children.ts|src/jsx/context.ts|src/jsx/dom/context.ts|src/jsx/dom/render.ts|src/jsx/hooks/index.ts|src/jsx/intrinsic-element/common.ts|src/jsx/intrinsic-element/components.ts|src/jsx/types.ts`
- **Confidence rationale:** Confirmed static cycle using import type / export type on at least one edge. Because TypeScript erases type-only imports at compile time, runtime impact is absent and maintainability risk is possible only if switched to value imports.
- **[code]** `src/jsx/base.ts:18-18` — `import { domRenderers } from './intrinsic-element/common'`
- **[code]** `src/jsx/intrinsic-element/common.ts:1-1` — `import type { Props } from '../base'`

#### [CONFIRMED] Type-only import cycle exists across 3 source files (2 cycles in SCC, [type-only]): src/jsx/components.ts -> src/jsx/dom/components.ts -> src/jsx/components.ts
- **ID:** `cycle:type-only:src/jsx/components.ts|src/jsx/dom/components.ts|src/jsx/streaming.ts`
- **Confidence rationale:** Confirmed static cycle using import type / export type on at least one edge. Because TypeScript erases type-only imports at compile time, runtime impact is absent and maintainability risk is possible only if switched to value imports.
- **[code]** `src/jsx/components.ts:8-8` — `import { ErrorBoundary as ErrorBoundaryDomRenderer } from './dom/components'`
- **[code]** `src/jsx/dom/components.ts:2-2` — `import type { ErrorHandler, FallbackRender } from '../components'`

#### [CONFIRMED] Type-only import cycle exists across 2 source files (1 cycle in SCC, [type-only]): src/utils/jwt/jws.ts -> src/utils/jwt/types.ts -> src/utils/jwt/jws.ts
- **ID:** `cycle:type-only:src/utils/jwt/jws.ts|src/utils/jwt/types.ts`
- **Confidence rationale:** Confirmed static cycle using import type / export type on at least one edge. Because TypeScript erases type-only imports at compile time, runtime impact is absent and maintainability risk is possible only if switched to value imports.
- **[code]** `src/utils/jwt/jws.ts:10-10` — `import { CryptoKeyUsage, JwtAlgorithmNotImplemented } from './types'`
- **[code]** `src/utils/jwt/types.ts:156-156` — `export type { HonoJsonWebKey } from './jws'`

### Hotspots (Churn × Complexity) (20)

#### [CONFIRMED] Hotspot: src/jsx/dom/render.ts ranks in the top 10% by churn x complexity (score=482723, churn=2003, complexity=241, commits=52; most complex function: build, lines 605-823, fnComplexity=83)
- **ID:** `hotspot:src/jsx/dom/render.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 52 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/jsx/dom/render.ts) `churn-x-complexity-top-10pct` = `482723` (threshold: `26200`)
- **[git]** (src/jsx/dom/render.ts) 52 commits, churn=2003 (+1494/-509), 9 authors (commits: `1821a1c1`, `6a87bbf6`, `6dc11ed0`, `bfdc9723`, `c49a32dd`)
- **[code]** `src/jsx/dom/render.ts:605-823` — `export const build = (context: Context, node: NodeObject, children?: Child[]): void => { ⏎   const buildWithPreviousChildren = !children && `

#### [CONFIRMED] Hotspot: src/context.ts ranks in the top 10% by churn x complexity (score=211112, churn=4798, complexity=44, commits=242; most complex function: Context.#newResponse, lines 674-722, fnComplexity=18)
- **ID:** `hotspot:src/context.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 242 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/context.ts) `churn-x-complexity-top-10pct` = `211112` (threshold: `26200`)
- **[git]** (src/context.ts) 242 commits, churn=4798 (+2850/-1948), 43 authors (commits: `5fd940b6`, `01e7ba0f`, `17ad0e21`, `6465a911`, `e78466ef`)
- **[code]** `src/context.ts:674-722` — `  #newResponse( ⏎     data: Data | null, ⏎     arg?: StatusCode | ResponseOrInit, ⏎     headers?: HeaderRecord ⏎   ): Response { ⏎     let r`

#### [CONFIRMED] Hotspot: src/jsx/base.ts ranks in the top 10% by churn x complexity (score=113565, churn=1005, complexity=113, commits=43; most complex function: attributeToBuffer, lines 178-235, fnComplexity=22)
- **ID:** `hotspot:src/jsx/base.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 43 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/jsx/base.ts) `churn-x-complexity-top-10pct` = `113565` (threshold: `26200`)
- **[git]** (src/jsx/base.ts) 43 commits, churn=1005 (+787/-218), 12 authors (commits: `346281e8`, `6a87bbf6`, `a4b4e934`, `6e8fbe18`, `eb754bd5`)
- **[code]** `src/jsx/base.ts:178-235` — `export const attributeToBuffer = ( ⏎   buffer: StringBuffer, ⏎   prefix: string, ⏎   key: string, ⏎   v: unknown, ⏎   tag?: string ⏎ ): void`

#### [CONFIRMED] Hotspot: src/router/trie-router/node.ts ranks in the top 10% by churn x complexity (score=83640, churn=1640, complexity=51, commits=67; most complex function: Node.search, lines 84-226, fnComplexity=35)
- **ID:** `hotspot:src/router/trie-router/node.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 67 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/router/trie-router/node.ts) `churn-x-complexity-top-10pct` = `83640` (threshold: `26200`)
- **[git]** (src/router/trie-router/node.ts) 67 commits, churn=1640 (+926/-714), 12 authors (commits: `d6e48048`, `009db6b3`, `08807ce1`, `466f7795`, `9194fcc2`)
- **[code]** `src/router/trie-router/node.ts:84-226` — `  search(method: string, path: string): [[T, Params][]] { ⏎     const handlerSets: HandlerParamsSet<T>[] = [] ⏎     this.#params = emptyPara`

#### [CONFIRMED] Hotspot: src/utils/url.ts ranks in the top 10% by churn x complexity (score=80704, churn=1261, complexity=64, commits=82; most complex function: _getQueryParam, lines 195-290, fnComplexity=30)
- **ID:** `hotspot:src/utils/url.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 82 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/utils/url.ts) `churn-x-complexity-top-10pct` = `80704` (threshold: `26200`)
- **[git]** (src/utils/url.ts) 82 commits, churn=1261 (+785/-476), 15 authors (commits: `05239fd2`, `d07b2c12`, `19069e71`, `0c91d4e7`, `b982c029`)
- **[code]** `src/utils/url.ts:195-290` — `const _getQueryParam = ( ⏎   url: string, ⏎   key?: string, ⏎   multiple?: boolean ⏎ ): string | undefined | Record<string, string> | string`

#### [CONFIRMED] Hotspot: src/router/reg-exp-router/router.ts ranks in the top 10% by churn x complexity (score=69120, churn=2560, complexity=27, commits=51; most complex function: RegExpRouter.add, lines 59-90, fnComplexity=11)
- **ID:** `hotspot:src/router/reg-exp-router/router.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 51 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/router/reg-exp-router/router.ts) `churn-x-complexity-top-10pct` = `69120` (threshold: `26200`)
- **[git]** (src/router/reg-exp-router/router.ts) 51 commits, churn=2560 (+1338/-1222), 7 authors (commits: `9ead0de6`, `d07b2c12`, `8a103aa5`, `009db6b3`, `4b44abe1`)
- **[code]** `src/router/reg-exp-router/router.ts:59-90` — `  add(method: string, path: string, handler: T) { ⏎     const handlers = this.#handlers ⏎     if (!handlers) { ⏎       throw new Error(MESSA`

#### [CONFIRMED] Hotspot: src/utils/jwt/jwt.ts ranks in the top 10% by churn x complexity (score=68640, churn=1040, complexity=66, commits=38; most complex function: verify, lines 109-207, fnComplexity=38)
- **ID:** `hotspot:src/utils/jwt/jwt.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 38 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/utils/jwt/jwt.ts) `churn-x-complexity-top-10pct` = `68640` (threshold: `26200`)
- **[git]** (src/utils/jwt/jwt.ts) 38 commits, churn=1040 (+675/-365), 19 authors (commits: `c59d3dda`, `9995a384`, `e1dd5885`, `52febbcc`, `a5bd9ebe`)
- **[code]** `src/utils/jwt/jwt.ts:109-207` — `export const verify = async ( ⏎   token: string, ⏎   publicKey: SignatureKey, ⏎   algOrOptions: SignatureAlgorithm | VerifyOptionsWithAlg ⏎ `

#### [CONFIRMED] Hotspot: src/hono-base.ts ranks in the top 10% by churn x complexity (score=60575, churn=2423, complexity=25, commits=115; most complex function: Hono.#dispatch, lines 341-402, fnComplexity=10)
- **ID:** `hotspot:src/hono-base.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 115 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/hono-base.ts) `churn-x-complexity-top-10pct` = `60575` (threshold: `26200`)
- **[git]** (src/hono-base.ts) 115 commits, churn=2423 (+1435/-988), 20 authors (commits: `5fd940b6`, `01e7ba0f`, `b982c029`, `34f90432`, `e9c01079`)
- **[code]** `src/hono-base.ts:341-402` — `  #dispatch( ⏎     request: Request, ⏎     executionCtx: ExecutionContext | FetchEventLike | undefined, ⏎     env: E['Bindings'], ⏎     meth`

#### [CONFIRMED] Hotspot: src/validator/validator.ts ranks in the top 10% by churn x complexity (score=56694, churn=2577, complexity=22, commits=81; most complex function: getValidationTarget, lines 55-94, fnComplexity=13)
- **ID:** `hotspot:src/validator/validator.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 81 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/validator/validator.ts) `churn-x-complexity-top-10pct` = `56694` (threshold: `26200`)
- **[git]** (src/validator/validator.ts) 81 commits, churn=2577 (+1399/-1178), 18 authors (commits: `dd26925b`, `9283c155`, `b0af6bb9`, `d88fab37`, `683ea769`)
- **[code]** `src/validator/validator.ts:55-94` — `export const getValidationTarget = ( ⏎   c: Context, ⏎   target: keyof ValidationTargets ⏎ ): unknown | Promise<unknown> => { ⏎   const cont`

#### [CONFIRMED] Hotspot: adapters/aws-lambda/src/handler.ts ranks in the top 10% by churn x complexity (score=50481, churn=711, complexity=71, commits=6; most complex function: EventProcessor.createResult, lines 357-401, fnComplexity=9)
- **ID:** `hotspot:adapters/aws-lambda/src/handler.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 6 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (adapters/aws-lambda/src/handler.ts) `churn-x-complexity-top-10pct` = `50481` (threshold: `26200`)
- **[git]** (adapters/aws-lambda/src/handler.ts) 6 commits, churn=711 (+704/-7), 3 authors (commits: `dac2420f`, `60b63c79`, `499d7950`, `64d4cd22`, `8b7f9e97`)
- **[code]** `adapters/aws-lambda/src/handler.ts:357-401` — `  async createResult( ⏎     event: E, ⏎     res: Response, ⏎     options: Pick<HandleOptions, 'isContentTypeBinary'> ⏎   ): Promise<APIGatew`

#### [CONFIRMED] Hotspot: src/jsx/hooks/index.ts ranks in the top 10% by churn x complexity (score=47515, churn=1105, complexity=43, commits=31; most complex function: useState, lines 182-243, fnComplexity=12)
- **ID:** `hotspot:src/jsx/hooks/index.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 31 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/jsx/hooks/index.ts) `churn-x-complexity-top-10pct` = `47515` (threshold: `26200`)
- **[git]** (src/jsx/hooks/index.ts) 31 commits, churn=1105 (+771/-334), 7 authors (commits: `2df0b476`, `224d2f5c`, `5d59ac77`, `b6f4bcdc`, `ad0bba09`)
- **[code]** `src/jsx/hooks/index.ts:182-243` — `export const useState: UseStateType = <T>( ⏎   initialState?: T | (() => T) ⏎ ): [T, UpdateStateFunction<T>] => { ⏎   const resolveInitialSt`

#### [CONFIRMED] Hotspot: src/request.ts ranks in the top 10% by churn x complexity (score=46977, churn=2237, complexity=21, commits=100; most complex function: cloneRawRequest, lines 438-473, fnComplexity=5)
- **ID:** `hotspot:src/request.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 100 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/request.ts) `churn-x-complexity-top-10pct` = `46977` (threshold: `26200`)
- **[git]** (src/request.ts) 100 commits, churn=2237 (+1349/-888), 20 authors (commits: `7a34a89a`, `371b2877`, `52944f06`, `59dc47d7`, `6d73a74f`)
- **[code]** `src/request.ts:438-473` — `export const cloneRawRequest = async (req: HonoRequest): Promise<Request> => { ⏎   if (!req.raw.bodyUsed) { ⏎     return req.raw.clone() ⏎  `

#### [CONFIRMED] Hotspot: src/helper/ssg/ssg.ts ranks in the top 10% by churn x complexity (score=43400, churn=700, complexity=62, commits=25; most complex function: toSSG, lines 374-458, fnComplexity=22)
- **ID:** `hotspot:src/helper/ssg/ssg.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 25 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/helper/ssg/ssg.ts) `churn-x-complexity-top-10pct` = `43400` (threshold: `26200`)
- **[git]** (src/helper/ssg/ssg.ts) 25 commits, churn=700 (+579/-121), 12 authors (commits: `958f00c0`, `7852e0a1`, `e44d0a53`, `6969cd9c`, `3a67f7f3`)
- **[code]** `src/helper/ssg/ssg.ts:374-458` — `export const toSSG: ToSSGInterface = async (app, fs, options) => { ⏎   let result: ToSSGResult | undefined ⏎   const getInfoPromises: Promis`

#### [CONFIRMED] Hotspot: src/jsx/dom/intrinsic-element/components.ts ranks in the top 10% by churn x complexity (score=38808, churn=539, complexity=72, commits=9; most complex function: documentMetadataTag, lines 58-256, fnComplexity=49)
- **ID:** `hotspot:src/jsx/dom/intrinsic-element/components.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 9 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/jsx/dom/intrinsic-element/components.ts) `churn-x-complexity-top-10pct` = `38808` (threshold: `26200`)
- **[git]** (src/jsx/dom/intrinsic-element/components.ts) 9 commits, churn=539 (+491/-48), 5 authors (commits: `35483613`, `2df0b476`, `8217d9ec`, `b6f4bcdc`, `5f78e4e1`)
- **[code]** `src/jsx/dom/intrinsic-element/components.ts:58-256` — `const documentMetadataTag = ( ⏎   tag: string, ⏎   props: Props, ⏎   preserveNodeType: PreserveNodeType | undefined, ⏎   supportSort: boolea`

#### [CONFIRMED] Hotspot: src/utils/cookie.ts ranks in the top 10% by churn x complexity (score=38500, churn=700, complexity=55, commits=47; most complex function: _serialize, lines 184-270, fnComplexity=26)
- **ID:** `hotspot:src/utils/cookie.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 47 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/utils/cookie.ts) `churn-x-complexity-top-10pct` = `38500` (threshold: `26200`)
- **[git]** (src/utils/cookie.ts) 47 commits, churn=700 (+496/-204), 17 authors (commits: `83cd3808`, `fd7a3305`, `456fe463`, `f98dcc9c`, `241ae4c7`)
- **[code]** `src/utils/cookie.ts:184-270` — `const _serialize = (name: string, value: string, opt: CookieOptions = {}): string => { ⏎   if (!validCookieNameRegEx.test(name)) { ⏎     thr`

#### [CONFIRMED] Hotspot: src/router/linear-router/router.ts ranks in the top 10% by churn x complexity (score=32391, churn=531, complexity=61, commits=25; most complex function: LinearRouter.match, lines 44-188, fnComplexity=50)
- **ID:** `hotspot:src/router/linear-router/router.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 25 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/router/linear-router/router.ts) `churn-x-complexity-top-10pct` = `32391` (threshold: `26200`)
- **[git]** (src/router/linear-router/router.ts) 25 commits, churn=531 (+360/-171), 8 authors (commits: `9ead0de6`, `408dd6b2`, `e04b4f2f`, `397574c1`, `79bd2775`)
- **[code]** `src/router/linear-router/router.ts:44-188` — `  match(method: string, path: string): Result<T> { ⏎     const handlers: [T, Params][] = [] ⏎     ROUTES_LOOP: for (let i = 0, len = this.#r`

#### [CONFIRMED] Hotspot: src/jsx/signal/index.ts ranks in the top 10% by churn x complexity (score=31122, churn=494, complexity=63, commits=2; most complex function: createComputed, lines 232-297, fnComplexity=15)
- **ID:** `hotspot:src/jsx/signal/index.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 2 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/jsx/signal/index.ts) `churn-x-complexity-top-10pct` = `31122` (threshold: `26200`)
- **[git]** (src/jsx/signal/index.ts) 2 commits, churn=494 (+493/-1), 2 authors (commits: `346281e8`, `6a87bbf6`)
- **[code]** `src/jsx/signal/index.ts:232-297` — `const createComputed = <T>(fn: () => T): ReadonlySignal<T> => { ⏎   let value: T ⏎   let error: unknown ⏎   let state = 0 // 0: not computed`

#### [CONFIRMED] Hotspot: src/utils/ipaddr.ts ranks in the top 10% by churn x complexity (score=29808, churn=414, complexity=72, commits=9; most complex function: convertIPv6ToBinary, lines 158-294, fnComplexity=36)
- **ID:** `hotspot:src/utils/ipaddr.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 9 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/utils/ipaddr.ts) `churn-x-complexity-top-10pct` = `29808` (threshold: `26200`)
- **[git]** (src/utils/ipaddr.ts) 9 commits, churn=414 (+394/-20), 6 authors (commits: `c91ec9b6`, `c78932d7`, `d22ff9c6`, `bcd290a6`, `c831020f`)
- **[code]** `src/utils/ipaddr.ts:158-294` — `export const convertIPv6ToBinary = (ipv6: string): bigint => { ⏎   const length = ipv6.length ⏎   const sections: number[] = [] ⏎   let hasZ`

#### [CONFIRMED] Hotspot: src/router/reg-exp-router/node.ts ranks in the top 10% by churn x complexity (score=29268, churn=542, complexity=54, commits=24; most complex function: Node.insert, lines 55-155, fnComplexity=34)
- **ID:** `hotspot:src/router/reg-exp-router/node.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 24 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/router/reg-exp-router/node.ts) `churn-x-complexity-top-10pct` = `29268` (threshold: `26200`)
- **[git]** (src/router/reg-exp-router/node.ts) 24 commits, churn=542 (+367/-175), 8 authors (commits: `03358245`, `3df015d5`, `8a103aa5`, `009db6b3`, `b0d28c42`)
- **[code]** `src/router/reg-exp-router/node.ts:55-155` — `  insert( ⏎     tokens: readonly string[], ⏎     index: number, ⏎     paramMap: ParamAssocArray, ⏎     context: Context, ⏎     keys: string[`

#### [CONFIRMED] Hotspot: src/middleware/cache/index.ts ranks in the top 10% by churn x complexity (score=26200, churn=524, complexity=50, commits=27; most complex function: cache, lines 177-318, fnComplexity=31)
- **ID:** `hotspot:src/middleware/cache/index.ts`
- **Confidence rationale:** Confirmed static branch complexity and Git churn across 27 commits (top-10% cutoff=26200); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.
- **[metric]** (src/middleware/cache/index.ts) `churn-x-complexity-top-10pct` = `26200` (threshold: `26200`)
- **[git]** (src/middleware/cache/index.ts) 27 commits, churn=524 (+421/-103), 12 authors (commits: `7a34a89a`, `9c28d724`, `3bc96ba9`, `a48c8bf2`, `e59db594`)
- **[code]** `src/middleware/cache/index.ts:177-318` — `export const cache = (options: { ⏎   cacheName: string | ((c: Context) => Promise<string> | string) ⏎   wait?: boolean ⏎   cacheControl?: st`

### Hidden Co-Change Coupling (6)

#### [CONFIRMED] Co-change pair without import edge: src/jsx/dom/index.ts and src/jsx/index.ts changed together in 10 commits (Jaccard=0.1786, folderDistance=1)
- **ID:** `hidden-coupling:src/jsx/dom/index.ts|src/jsx/index.ts`
- **Confidence rationale:** Confirmed from Git commit history and verified absence of a static import edge in either direction; whether this reflects hidden architectural coupling or coincidental feature edits is a possible interpretation.
- **[git]** 10 shared non-bulk commits between src/jsx/dom/index.ts (20 commits) and src/jsx/index.ts (46 commits) (commits: `9c21cc6f`, `593cb7a8`, `0726357b`, `06531536`, `6ebe7559`)
- **[metric]** `co-change-jaccard` = `0.1786` (threshold: `0.15`)

#### [CONFIRMED] Co-change pair without import edge [sibling-pattern]: src/middleware/basic-auth/index.ts and src/middleware/bearer-auth/index.ts changed together in 12 commits (Jaccard=0.1935, folderDistance=2)
- **ID:** `hidden-coupling:src/middleware/basic-auth/index.ts|src/middleware/bearer-auth/index.ts`
- **Confidence rationale:** Confirmed from Git commit history and verified absence of a static import edge in either direction; whether this reflects hidden architectural coupling or coincidental feature edits is a possible interpretation. Tagged sibling-pattern because both files share the same filename in parallel sibling folders.
- **[git]** 12 shared non-bulk commits between src/middleware/basic-auth/index.ts (43 commits) and src/middleware/bearer-auth/index.ts (31 commits) (commits: `ed1d5f72`, `0d71f60d`, `882e75a3`, `baa231e5`, `28de9b32`)
- **[metric]** `co-change-jaccard` = `0.1935` (threshold: `0.15`)

#### [CONFIRMED] Co-change pair without import edge [sibling-pattern]: src/router/linear-router/router.ts and src/router/pattern-router/router.ts changed together in 10 commits (Jaccard=0.2381, folderDistance=2)
- **ID:** `hidden-coupling:src/router/linear-router/router.ts|src/router/pattern-router/router.ts`
- **Confidence rationale:** Confirmed from Git commit history and verified absence of a static import edge in either direction; whether this reflects hidden architectural coupling or coincidental feature edits is a possible interpretation. Tagged sibling-pattern because both files share the same filename in parallel sibling folders.
- **[git]** 10 shared non-bulk commits between src/router/linear-router/router.ts (25 commits) and src/router/pattern-router/router.ts (27 commits) (commits: `9ead0de6`, `408dd6b2`, `d07b2c12`, `466f7795`, `e239a7da`)
- **[metric]** `co-change-jaccard` = `0.2381` (threshold: `0.15`)

#### [CONFIRMED] Co-change pair without import edge [sibling-pattern]: src/middleware/logger/index.ts and src/middleware/powered-by/index.ts changed together in 7 commits (Jaccard=0.1707, folderDistance=2)
- **ID:** `hidden-coupling:src/middleware/logger/index.ts|src/middleware/powered-by/index.ts`
- **Confidence rationale:** Confirmed from Git commit history and verified absence of a static import edge in either direction; whether this reflects hidden architectural coupling or coincidental feature edits is a possible interpretation. Tagged sibling-pattern because both files share the same filename in parallel sibling folders.
- **[git]** 7 shared non-bulk commits between src/middleware/logger/index.ts (34 commits) and src/middleware/powered-by/index.ts (14 commits) (commits: `bd36ad10`, `6a96ace9`, `e2d704fd`, `798425a1`, `7c87ac68`)
- **[metric]** `co-change-jaccard` = `0.1707` (threshold: `0.15`)

#### [CONFIRMED] Co-change pair without import edge [sibling-pattern]: adapters/aws-lambda/src/handler.ts and adapters/lambda-edge/src/handler.ts changed together in 3 commits (Jaccard=0.375, folderDistance=4)
- **ID:** `hidden-coupling:adapters/aws-lambda/src/handler.ts|adapters/lambda-edge/src/handler.ts`
- **Confidence rationale:** Confirmed from Git commit history and verified absence of a static import edge in either direction; whether this reflects hidden architectural coupling or coincidental feature edits is a possible interpretation. Tagged sibling-pattern because both files share the same filename in parallel sibling folders.
- **[git]** 3 shared non-bulk commits between adapters/aws-lambda/src/handler.ts (6 commits) and adapters/lambda-edge/src/handler.ts (5 commits) (commits: `dac2420f`, `499d7950`, `64d4cd22`)
- **[metric]** `co-change-jaccard` = `0.375` (threshold: `0.15`)

#### [CONFIRMED] Co-change pair without import edge [sibling-pattern]: src/router/smart-router/router.ts and src/router/trie-router/router.ts changed together in 3 commits (Jaccard=0.15, folderDistance=2)
- **ID:** `hidden-coupling:src/router/smart-router/router.ts|src/router/trie-router/router.ts`
- **Confidence rationale:** Confirmed from Git commit history and verified absence of a static import edge in either direction; whether this reflects hidden architectural coupling or coincidental feature edits is a possible interpretation. Tagged sibling-pattern because both files share the same filename in parallel sibling folders.
- **[git]** 3 shared non-bulk commits between src/router/smart-router/router.ts (9 commits) and src/router/trie-router/router.ts (14 commits) (commits: `7b308358`, `10a5e65e`, `390d05b0`)
- **[metric]** `co-change-jaccard` = `0.15` (threshold: `0.15`)

### Unused Exports (133)

#### [POSSIBLE] Export 'AntUpgradeWebSocketOptions' in adapters/ant/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/ant/src/index.ts#AntUpgradeWebSocketOptions@9`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/ant/src/index.ts:9-9` — `export type { AntUpgradeWebSocketOptions } from './websocket'`

#### [POSSIBLE] Export 'antFileSystemModule' in adapters/ant/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/ant/src/index.ts#antFileSystemModule@7`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/ant/src/index.ts:7-7` — `export { antFileSystemModule, toSSG } from './ssg'`

#### [POSSIBLE] Export 'getAntServer' in adapters/ant/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/ant/src/index.ts#getAntServer@11`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/ant/src/index.ts:11-11` — `export { getAntServer } from './server'`

#### [POSSIBLE] Export 'getConnInfo' in adapters/ant/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/ant/src/index.ts#getConnInfo@10`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/ant/src/index.ts:10-10` — `export { getConnInfo } from './conninfo'`

#### [POSSIBLE] Export 'serveStatic' in adapters/ant/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/ant/src/index.ts#serveStatic@6`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/ant/src/index.ts:6-6` — `export { serveStatic } from './serve-static'`

#### [POSSIBLE] Export 'toSSG' in adapters/ant/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/ant/src/index.ts#toSSG@7`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/ant/src/index.ts:7-7` — `export { antFileSystemModule, toSSG } from './ssg'`

#### [POSSIBLE] Export 'upgradeWebSocket' in adapters/ant/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/ant/src/index.ts#upgradeWebSocket@8`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/ant/src/index.ts:8-8` — `export { upgradeWebSocket } from './websocket'`

#### [POSSIBLE] Export 'createWSContext' in adapters/ant/src/websocket.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/ant/src/websocket.ts#createWSContext@36`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/ant/src/websocket.ts:36-36` — `export const createWSContext = (socket: WebSocket, url: URL): WSContext<WebSocket> =>`

#### [POSSIBLE] Export 'ALBProcessor' in adapters/aws-lambda/src/handler.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/aws-lambda/src/handler.ts#ALBProcessor@518`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/handler.ts:518-518` — `export class ALBProcessor extends EventProcessor<ALBProxyEvent> {`

#### [POSSIBLE] Export 'ALBProxyEvent' in adapters/aws-lambda/src/handler.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/aws-lambda/src/handler.ts#ALBProxyEvent@86`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/handler.ts:86-86` — `export interface ALBProxyEvent {`

#### [POSSIBLE] Export 'APIGatewayProxyEvent' in adapters/aws-lambda/src/handler.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/aws-lambda/src/handler.ts#APIGatewayProxyEvent@65`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/handler.ts:65-65` — `export interface APIGatewayProxyEvent {`

#### [POSSIBLE] Export 'APIGatewayProxyEventV2' in adapters/aws-lambda/src/handler.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/aws-lambda/src/handler.ts#APIGatewayProxyEventV2@42`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/handler.ts:42-42` — `export interface APIGatewayProxyEventV2 {`

#### [POSSIBLE] Export 'EventProcessor' in adapters/aws-lambda/src/handler.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:adapters/aws-lambda/src/handler.ts#EventProcessor@288`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/handler.ts:288-288` — `export abstract class EventProcessor<E extends LambdaEvent> {`

#### [POSSIBLE] Export 'EventV1Processor' in adapters/aws-lambda/src/handler.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/aws-lambda/src/handler.ts#EventV1Processor@458`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/handler.ts:458-458` — `export class EventV1Processor extends EventProcessor<APIGatewayProxyEvent> {`

#### [POSSIBLE] Export 'EventV2Processor' in adapters/aws-lambda/src/handler.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/aws-lambda/src/handler.ts#EventV2Processor@419`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/handler.ts:419-419` — `export class EventV2Processor extends EventProcessor<APIGatewayProxyEventV2> {`

#### [POSSIBLE] Export 'LatticeProxyEventV2' in adapters/aws-lambda/src/handler.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/aws-lambda/src/handler.ts#LatticeProxyEventV2@30`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/handler.ts:30-30` — `export interface LatticeProxyEventV2 {`

#### [POSSIBLE] Export 'LatticeV2Processor' in adapters/aws-lambda/src/handler.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:adapters/aws-lambda/src/handler.ts#LatticeV2Processor@599`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/handler.ts:599-599` — `export class LatticeV2Processor extends EventProcessor<LatticeProxyEventV2> {`

#### [POSSIBLE] Export 'getProcessor' in adapters/aws-lambda/src/handler.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/aws-lambda/src/handler.ts#getProcessor@640`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/handler.ts:640-640` — `export const getProcessor = (event: LambdaEvent): EventProcessor<LambdaEvent> => {`

#### [POSSIBLE] Export 'isContentEncodingBinary' in adapters/aws-lambda/src/handler.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/aws-lambda/src/handler.ts#isContentEncodingBinary@695`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/handler.ts:695-695` — `export const isContentEncodingBinary = (contentEncoding: string | null) => {`

#### [POSSIBLE] Export 'ALBRequestContext' in adapters/aws-lambda/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/aws-lambda/src/index.ts#ALBRequestContext@9`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/index.ts:9-9` — `export type {`

#### [POSSIBLE] Export 'APIGatewayProxyResult' in adapters/aws-lambda/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/aws-lambda/src/index.ts#APIGatewayProxyResult@8`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/index.ts:8-8` — `export type { APIGatewayProxyResult, LambdaEvent } from './handler'`

#### [POSSIBLE] Export 'ApiGatewayRequestContext' in adapters/aws-lambda/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/aws-lambda/src/index.ts#ApiGatewayRequestContext@9`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/index.ts:9-9` — `export type {`

#### [POSSIBLE] Export 'ApiGatewayRequestContextV2' in adapters/aws-lambda/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/aws-lambda/src/index.ts#ApiGatewayRequestContextV2@9`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/index.ts:9-9` — `export type {`

#### [POSSIBLE] Export 'LambdaContext' in adapters/aws-lambda/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/aws-lambda/src/index.ts#LambdaContext@9`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/index.ts:9-9` — `export type {`

#### [POSSIBLE] Export 'LambdaEvent' in adapters/aws-lambda/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/aws-lambda/src/index.ts#LambdaEvent@8`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/index.ts:8-8` — `export type { APIGatewayProxyResult, LambdaEvent } from './handler'`

#### [POSSIBLE] Export 'defaultIsContentTypeBinary' in adapters/aws-lambda/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/aws-lambda/src/index.ts#defaultIsContentTypeBinary@6`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/index.ts:6-6` — `export { handle, streamHandle, defaultIsContentTypeBinary } from './handler'`

#### [POSSIBLE] Export 'getConnInfo' in adapters/aws-lambda/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/aws-lambda/src/index.ts#getConnInfo@7`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/index.ts:7-7` — `export { getConnInfo } from './conninfo'`

#### [POSSIBLE] Export 'handle' in adapters/aws-lambda/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/aws-lambda/src/index.ts#handle@6`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/index.ts:6-6` — `export { handle, streamHandle, defaultIsContentTypeBinary } from './handler'`

#### [POSSIBLE] Export 'streamHandle' in adapters/aws-lambda/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/aws-lambda/src/index.ts#streamHandle@6`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/index.ts:6-6` — `export { handle, streamHandle, defaultIsContentTypeBinary } from './handler'`

#### [POSSIBLE] Export 'ClientContext' in adapters/aws-lambda/src/types.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:adapters/aws-lambda/src/types.ts#ClientContext@8`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/types.ts:8-8` — `export interface ClientContext {`

#### [POSSIBLE] Export 'ClientContextClient' in adapters/aws-lambda/src/types.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:adapters/aws-lambda/src/types.ts#ClientContextClient@15`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/types.ts:15-15` — `export interface ClientContextClient {`

#### [POSSIBLE] Export 'ClientContextEnv' in adapters/aws-lambda/src/types.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:adapters/aws-lambda/src/types.ts#ClientContextEnv@23`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/types.ts:23-23` — `export interface ClientContextEnv {`

#### [POSSIBLE] Export 'CognitoIdentity' in adapters/aws-lambda/src/types.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:adapters/aws-lambda/src/types.ts#CognitoIdentity@3`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/aws-lambda/src/types.ts:3-3` — `export interface CognitoIdentity {`

#### [POSSIBLE] Export 'BunWebSocketData' in adapters/bun/src/index.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/bun/src/index.ts#BunWebSocketData@9`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/bun/src/index.ts:9-9` — `export type { BunWebSocketData, BunWebSocketHandler } from './websocket'`

#### [POSSIBLE] Export 'BunWebSocketHandler' in adapters/bun/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/bun/src/index.ts#BunWebSocketHandler@9`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/bun/src/index.ts:9-9` — `export type { BunWebSocketData, BunWebSocketHandler } from './websocket'`

#### [POSSIBLE] Export 'bunFileSystemModule' in adapters/bun/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/bun/src/index.ts#bunFileSystemModule@7`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/bun/src/index.ts:7-7` — `export { bunFileSystemModule, toSSG } from './ssg'`

#### [POSSIBLE] Export 'createBunWebSocket' in adapters/bun/src/index.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/bun/src/index.ts#createBunWebSocket@8`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/bun/src/index.ts:8-8` — `export { createBunWebSocket, upgradeWebSocket, websocket } from './websocket'`

#### [POSSIBLE] Export 'getBunServer' in adapters/bun/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/bun/src/index.ts#getBunServer@11`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/bun/src/index.ts:11-11` — `export { getBunServer } from './server'`

#### [POSSIBLE] Export 'getConnInfo' in adapters/bun/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/bun/src/index.ts#getConnInfo@10`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/bun/src/index.ts:10-10` — `export { getConnInfo } from './conninfo'`

#### [POSSIBLE] Export 'serveStatic' in adapters/bun/src/index.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/bun/src/index.ts#serveStatic@6`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/bun/src/index.ts:6-6` — `export { serveStatic } from './serve-static'`

#### [POSSIBLE] Export 'toSSG' in adapters/bun/src/index.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/bun/src/index.ts#toSSG@7`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/bun/src/index.ts:7-7` — `export { bunFileSystemModule, toSSG } from './ssg'`

#### [POSSIBLE] Export 'upgradeWebSocket' in adapters/bun/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/bun/src/index.ts#upgradeWebSocket@8`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/bun/src/index.ts:8-8` — `export { createBunWebSocket, upgradeWebSocket, websocket } from './websocket'`

#### [POSSIBLE] Export 'websocket' in adapters/bun/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/bun/src/index.ts#websocket@8`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/bun/src/index.ts:8-8` — `export { createBunWebSocket, upgradeWebSocket, websocket } from './websocket'`

#### [POSSIBLE] Export 'BunServerWebSocket' in adapters/bun/src/websocket.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/bun/src/websocket.ts#BunServerWebSocket@8`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/bun/src/websocket.ts:8-8` — `export interface BunServerWebSocket<T> {`

#### [POSSIBLE] Export 'createWSContext' in adapters/bun/src/websocket.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/bun/src/websocket.ts#createWSContext@53`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/bun/src/websocket.ts:53-53` — `export const createWSContext = (ws: BunServerWebSocket<BunWebSocketData>): WSContext => {`

#### [POSSIBLE] Export 'getConnInfo' in adapters/cloudflare-workers/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/cloudflare-workers/src/index.ts#getConnInfo@8`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/cloudflare-workers/src/index.ts:8-8` — `export { getConnInfo } from './conninfo'`

#### [POSSIBLE] Export 'serveStatic' in adapters/cloudflare-workers/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/cloudflare-workers/src/index.ts#serveStatic@6`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/cloudflare-workers/src/index.ts:6-6` — `export { serveStatic } from './serve-static-module'`

#### [POSSIBLE] Export 'upgradeWebSocket' in adapters/cloudflare-workers/src/index.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/cloudflare-workers/src/index.ts#upgradeWebSocket@7`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/cloudflare-workers/src/index.ts:7-7` — `export { upgradeWebSocket } from './websocket'`

#### [POSSIBLE] Export 'KVAssetOptions' in adapters/cloudflare-workers/src/utils.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:adapters/cloudflare-workers/src/utils.ts#KVAssetOptions@5`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/cloudflare-workers/src/utils.ts:5-5` — `export type KVAssetOptions = {`

#### [POSSIBLE] Export 'denoFileSystemModule' in adapters/deno/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/deno/src/index.ts#denoFileSystemModule@7`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/deno/src/index.ts:7-7` — `export { toSSG, denoFileSystemModule } from './ssg.ts'`

#### [POSSIBLE] Export 'getConnInfo' in adapters/deno/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/deno/src/index.ts#getConnInfo@9`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/deno/src/index.ts:9-9` — `export { getConnInfo } from './conninfo.ts'`

#### [POSSIBLE] Export 'serveStatic' in adapters/deno/src/index.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/deno/src/index.ts#serveStatic@6`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/deno/src/index.ts:6-6` — `export { serveStatic } from './serve-static.ts'`

#### [POSSIBLE] Export 'toSSG' in adapters/deno/src/index.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/deno/src/index.ts#toSSG@7`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/deno/src/index.ts:7-7` — `export { toSSG, denoFileSystemModule } from './ssg.ts'`

#### [POSSIBLE] Export 'upgradeWebSocket' in adapters/deno/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/deno/src/index.ts#upgradeWebSocket@8`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/deno/src/index.ts:8-8` — `export { upgradeWebSocket } from './websocket.ts'`

#### [POSSIBLE] Export 'createBody' in adapters/lambda-edge/src/handler.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/lambda-edge/src/handler.ts#createBody@231`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/lambda-edge/src/handler.ts:231-231` — `export const createBody = (`

#### [POSSIBLE] Export 'isContentTypeBinary' in adapters/lambda-edge/src/handler.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:adapters/lambda-edge/src/handler.ts#isContentTypeBinary@247`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/lambda-edge/src/handler.ts:247-247` — `export const isContentTypeBinary = (contentType: string): boolean => {`

#### [POSSIBLE] Export 'Callback' in adapters/lambda-edge/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/lambda-edge/src/index.ts#Callback@8`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/lambda-edge/src/index.ts:8-8` — `export type {`

#### [POSSIBLE] Export 'CloudFrontConfig' in adapters/lambda-edge/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/lambda-edge/src/index.ts#CloudFrontConfig@8`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/lambda-edge/src/index.ts:8-8` — `export type {`

#### [POSSIBLE] Export 'CloudFrontEdgeEvent' in adapters/lambda-edge/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/lambda-edge/src/index.ts#CloudFrontEdgeEvent@8`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/lambda-edge/src/index.ts:8-8` — `export type {`

#### [POSSIBLE] Export 'CloudFrontRequest' in adapters/lambda-edge/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/lambda-edge/src/index.ts#CloudFrontRequest@8`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/lambda-edge/src/index.ts:8-8` — `export type {`

#### [POSSIBLE] Export 'CloudFrontResponse' in adapters/lambda-edge/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/lambda-edge/src/index.ts#CloudFrontResponse@8`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/lambda-edge/src/index.ts:8-8` — `export type {`

#### [POSSIBLE] Export 'getConnInfo' in adapters/lambda-edge/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/lambda-edge/src/index.ts#getConnInfo@7`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/lambda-edge/src/index.ts:7-7` — `export { getConnInfo } from './conninfo'`

#### [POSSIBLE] Export 'handle' in adapters/lambda-edge/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/lambda-edge/src/index.ts#handle@6`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/lambda-edge/src/index.ts:6-6` — `export { handle } from './handler'`

#### [POSSIBLE] Export 'fire' in adapters/service-worker/src/index.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:adapters/service-worker/src/index.ts#fire@36`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/service-worker/src/index.ts:36-36` — `export { handle, fire }`

#### [POSSIBLE] Export 'handle' in adapters/service-worker/src/index.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:adapters/service-worker/src/index.ts#handle@36`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `adapters/service-worker/src/index.ts:36-36` — `export { handle, fire }`

#### [POSSIBLE] Export 'getConnInfo' in adapters/vercel/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/vercel/src/index.ts#getConnInfo@7`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/vercel/src/index.ts:7-7` — `export { getConnInfo } from './conninfo'`

#### [POSSIBLE] Export 'handle' in adapters/vercel/src/index.ts is not referenced anywhere in the repo
- **ID:** `unused-export:adapters/vercel/src/index.ts#handle@6`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `adapters/vercel/src/index.ts:6-6` — `export { handle } from './handler'`

#### [POSSIBLE] Export 'InferRequestOptionsType' in src/client/types.ts is not referenced anywhere in the repo
- **ID:** `unused-export:src/client/types.ts#InferRequestOptionsType@273`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `src/client/types.ts:273-273` — `export type InferRequestOptionsType<T> = T extends (`

#### [POSSIBLE] Export 'Response' in src/client/types.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/client/types.ts#Response@232`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/client/types.ts:232-232` — `export interface Response extends ClientResponse<unknown> {}`

#### [POSSIBLE] Export 'TypedURL' in src/client/types.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/client/types.ts#TypedURL@215`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/client/types.ts:215-215` — `export interface TypedURL<`

#### [POSSIBLE] Export 'CloudflareAccessContext' in src/context.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/context.ts#CloudflareAccessContext@60`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/context.ts:60-60` — `export interface CloudflareAccessContext {`

#### [POSSIBLE] Export 'CloudflareAccessIdentity' in src/context.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/context.ts#CloudflareAccessIdentity@32`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/context.ts:32-32` — `export interface CloudflareAccessIdentity extends Record<string, unknown> {`

#### [POSSIBLE] Export 'Layout' in src/context.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/context.ts#Layout@129`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/context.ts:129-129` — `export type Layout<T = Record<string, any>> = (props: T) => any`

#### [POSSIBLE] Export 'Renderer' in src/context.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/context.ts#Renderer@119`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/context.ts:119-119` — `export type Renderer = ContextRenderer extends Function ? ContextRenderer : DefaultRenderer`

#### [POSSIBLE] Export 'Accept' in src/helper/accepts/accepts.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/helper/accepts/accepts.ts#Accept@5`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/helper/accepts/accepts.ts:5-5` — `export interface Accept {`

#### [POSSIBLE] Export 'acceptsConfig' in src/helper/accepts/accepts.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/helper/accepts/accepts.ts#acceptsConfig@11`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/helper/accepts/accepts.ts:11-11` — `export interface acceptsConfig {`

#### [POSSIBLE] Export 'acceptsOptions' in src/helper/accepts/accepts.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/helper/accepts/accepts.ts#acceptsOptions@17`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/helper/accepts/accepts.ts:17-17` — `export interface acceptsOptions extends acceptsConfig {`

#### [POSSIBLE] Export 'defaultMatch' in src/helper/accepts/accepts.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/helper/accepts/accepts.ts#defaultMatch@52`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/helper/accepts/accepts.ts:52-52` — `export const defaultMatch = (accepts: Accept[], config: acceptsConfig): string => {`

#### [POSSIBLE] Export 'EXTERNAL_CLASS_NAMES' in src/helper/css/common.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/helper/css/common.ts#EXTERNAL_CLASS_NAMES@10`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/helper/css/common.ts:10-10` — `export const EXTERNAL_CLASS_NAMES: unique symbol = Symbol()`

#### [POSSIBLE] Export 'IS_CSS_ESCAPED' in src/helper/css/common.ts is not referenced anywhere in the repo
- **ID:** `unused-export:src/helper/css/common.ts#IS_CSS_ESCAPED@21`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `src/helper/css/common.ts:21-21` — `export const IS_CSS_ESCAPED = Symbol()`

#### [POSSIBLE] Export 'buildStyleString' in src/helper/css/common.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/helper/css/common.ts#buildStyleString@143`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/helper/css/common.ts:143-143` — `export const buildStyleString = (`

#### [POSSIBLE] Export 'isPseudoGlobalSelectorRe' in src/helper/css/common.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/helper/css/common.ts#isPseudoGlobalSelectorRe@3`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/helper/css/common.ts:3-3` — `export const isPseudoGlobalSelectorRe = new RegExp(`^${PSEUDO_GLOBAL_SELECTOR}{(.*)}$`)`

#### [POSSIBLE] Export 'minify' in src/helper/css/common.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/helper/css/common.ts#minify@108`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/helper/css/common.ts:108-108` — `export const minify = (css: string): string => {`

#### [POSSIBLE] Export 'ComposeHandlers' in src/helper/handler/compose-handlers.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/helper/handler/compose-handlers.ts#ComposeHandlers@30`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/helper/handler/compose-handlers.ts:30-30` — `export interface ComposeHandlers<E extends Env, P extends string> {`

#### [POSSIBLE] Export 'booleanAttributes' in src/jsx/base.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/jsx/base.ts#booleanAttributes@106`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/jsx/base.ts:106-106` — `export const booleanAttributes = new Set([`

#### [POSSIBLE] Export 'ErrorHandler' in src/jsx/dom/render.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/jsx/dom/render.ts#ErrorHandler@35`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/jsx/dom/render.ts:35-35` — `export type ErrorHandler = (error: any, retry: () => void) => Child | undefined`

#### [POSSIBLE] Export 'build' in src/jsx/dom/render.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/jsx/dom/render.ts#build@605`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/jsx/dom/render.ts:605-605` — `export const build = (context: Context, node: NodeObject, children?: Child[]): void => {`

#### [POSSIBLE] Export 'DEFAULT_OPTIONS' in src/middleware/language/language.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/middleware/language/language.ts#DEFAULT_OPTIONS@51`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/middleware/language/language.ts:51-51` — `export const DEFAULT_OPTIONS: DetectorOptions = {`

#### [POSSIBLE] Export 'DetectorFunction' in src/middleware/language/language.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/middleware/language/language.ts#DetectorFunction@199`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/middleware/language/language.ts:199-199` — `export type DetectorFunction = (c: Context, options: DetectorOptions) => string | undefined`

#### [POSSIBLE] Export 'Detectors' in src/middleware/language/language.ts is not referenced anywhere in the repo
- **ID:** `unused-export:src/middleware/language/language.ts#Detectors@202`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `src/middleware/language/language.ts:202-202` — `export type Detectors = Record<keyof typeof detectors, DetectorFunction>`

#### [POSSIBLE] Export 'detectors' in src/middleware/language/language.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/middleware/language/language.ts#detectors@191`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/middleware/language/language.ts:191-191` — `export const detectors = {`

#### [POSSIBLE] Export 'normalizeLanguage' in src/middleware/language/language.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/middleware/language/language.ts#normalizeLanguage@84`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/middleware/language/language.ts:84-84` — `export const normalizeLanguage = (`

#### [POSSIBLE] Export 'parseAcceptLanguage' in src/middleware/language/language.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/middleware/language/language.ts#parseAcceptLanguage@74`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/middleware/language/language.ts:74-74` — `export function parseAcceptLanguage(header: string): Array<{ lang: string; q: number }> {`

#### [POSSIBLE] Export 'validateOptions' in src/middleware/language/language.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/middleware/language/language.ts#validateOptions@209`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/middleware/language/language.ts:209-209` — `export function validateOptions(options: DetectorOptions): void {`

#### [POSSIBLE] Export 'RequestIdOptions' in src/middleware/request-id/request-id.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/middleware/request-id/request-id.ts#RequestIdOptions@13`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/middleware/request-id/request-id.ts:13-13` — `export type RequestIdOptions = {`

#### [POSSIBLE] Export 'LABEL_REG_EXP_STR' in src/router/reg-exp-router/node.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/router/reg-exp-router/node.ts#LABEL_REG_EXP_STR@3`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/router/reg-exp-router/node.ts:3-3` — `export const LABEL_REG_EXP_STR = '[^/]+'`

#### [POSSIBLE] Export 'ReplacementMap' in src/router/reg-exp-router/trie.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/router/reg-exp-router/trie.ts#ReplacementMap@5`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/router/reg-exp-router/trie.ts:5-5` — `export type ReplacementMap = number[]`

#### [POSSIBLE] Export 'Accept' in src/utils/accept.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/accept.ts#Accept@1`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/accept.ts:1-1` — `export interface Accept {`

#### [POSSIBLE] Export 'Auth' in src/utils/basic-auth.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/basic-auth.ts#Auth@7`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/basic-auth.ts:7-7` — `export type Auth = (req: Request) => { username: string; password: string } | undefined`

#### [POSSIBLE] Export 'bufferToString' in src/utils/buffer.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/utils/buffer.ts#bufferToString@65`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/buffer.ts:65-65` — `export const bufferToString = (buffer: ArrayBuffer): string => {`

#### [POSSIBLE] Export 'equal' in src/utils/buffer.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/utils/buffer.ts#equal@8`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/buffer.ts:8-8` — `export const equal = (a: ArrayBuffer, b: ArrayBuffer): boolean => {`

#### [POSSIBLE] Export 'Pool' in src/utils/concurrent.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/concurrent.ts#Pool@8`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/concurrent.ts:8-8` — `export interface Pool {`

#### [POSSIBLE] Export 'CookieConstraint' in src/utils/cookie.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/cookie.ts#CookieConstraint@31`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/cookie.ts:31-31` — `export type CookieConstraint<Name> =`

#### [POSSIBLE] Export 'createHash' in src/utils/crypto.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/crypto.ts#createHash@33`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/crypto.ts:33-33` — `export const createHash = async (data: Data, algorithm: Algorithm): Promise<string | null> => {`

#### [POSSIBLE] Export 'md5' in src/utils/crypto.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/utils/crypto.ts#md5@27`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/crypto.ts:27-27` — `export const md5 = async (data: Data): Promise<string | null> => {`

#### [POSSIBLE] Export 'sha1' in src/utils/crypto.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/utils/crypto.ts#sha1@21`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/crypto.ts:21-21` — `export const sha1 = async (data: Data): Promise<string | null> => {`

#### [POSSIBLE] Export 'getFilePath' in src/utils/filepath.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/utils/filepath.ts#getFilePath@12`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/filepath.ts:12-12` — `export const getFilePath = (options: FilePathOptions): string | undefined => {`

#### [POSSIBLE] Export 'getFilePathWithoutDefaultDocument' in src/utils/filepath.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/utils/filepath.ts#getFilePathWithoutDefaultDocument@32`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/filepath.ts:32-32` — `export const getFilePathWithoutDefaultDocument = (`

#### [POSSIBLE] Export 'ContentlessStatusCode' in src/utils/http-status.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/http-status.ts#ContentlessStatusCode@62`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/http-status.ts:62-62` — `export type ContentlessStatusCode = 101 | 204 | 205 | 304`

#### [POSSIBLE] Export 'DeprecatedStatusCode' in src/utils/http-status.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/http-status.ts#DeprecatedStatusCode@8`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/http-status.ts:8-8` — `export type DeprecatedStatusCode = 305 | 306`

#### [POSSIBLE] Export 'InfoStatusCode' in src/utils/http-status.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/http-status.ts#InfoStatusCode@6`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/http-status.ts:6-6` — `export type InfoStatusCode = 100 | 101 | 102 | 103`

#### [POSSIBLE] Export 'UnofficialStatusCode' in src/utils/http-status.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/http-status.ts#UnofficialStatusCode@52`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/http-status.ts:52-52` — `export type UnofficialStatusCode = -1`

#### [POSSIBLE] Export 'convertIPv4BinaryToString' in src/utils/ipaddr.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/utils/ipaddr.ts#convertIPv4BinaryToString@301`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/ipaddr.ts:301-301` — `export const convertIPv4BinaryToString = (ipV4: bigint): string => {`

#### [POSSIBLE] Export 'expandIPv6' in src/utils/ipaddr.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/utils/ipaddr.ts#expandIPv6@13`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/ipaddr.ts:13-13` — `export const expandIPv6 = (ipV6: string): string => {`

#### [POSSIBLE] Export 'TokenHeader' in src/utils/jwt/jwt.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/jwt/jwt.ts#TokenHeader@38`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/jwt/jwt.ts:38-38` — `export interface TokenHeader {`

#### [POSSIBLE] Export 'VerifyOptionsWithAlg' in src/utils/jwt/jwt.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/jwt/jwt.ts#VerifyOptionsWithAlg@104`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/jwt/jwt.ts:104-104` — `export type VerifyOptionsWithAlg = {`

#### [POSSIBLE] Export 'decodeHeader' in src/utils/jwt/jwt.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/utils/jwt/jwt.ts#decodeHeader@300`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/jwt/jwt.ts:300-300` — `export const decodeHeader = (token: string): TokenHeader => {`

#### [POSSIBLE] Export 'isTokenHeader' in src/utils/jwt/jwt.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/utils/jwt/jwt.ts#isTokenHeader@51`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/jwt/jwt.ts:51-51` — `export function isTokenHeader(obj: unknown, typ?: string | string[]): obj is TokenHeader {`

#### [POSSIBLE] Export 'HonoJsonWebKey' in src/utils/jwt/types.ts is not referenced anywhere in the repo
- **ID:** `unused-export:src/utils/jwt/types.ts#HonoJsonWebKey@156`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `src/utils/jwt/types.ts:156-156` — `export type { HonoJsonWebKey } from './jws'`

#### [POSSIBLE] Export 'mimes' in src/utils/mime.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/mime.ts#mimes@29`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/mime.ts:29-29` — `export { baseMimes as mimes }`

#### [POSSIBLE] Export 'Equal' in src/utils/types.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/utils/types.ts#Equal@8`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/types.ts:8-8` — `export type Equal<X, Y> =`

#### [POSSIBLE] Export 'Expect' in src/utils/types.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/utils/types.ts#Expect@7`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/types.ts:7-7` — `export type Expect<T extends true> = T`

#### [POSSIBLE] Export 'InterfaceToType' in src/utils/types.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/types.ts#InterfaceToType@132`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/types.ts:132-132` — `export type InterfaceToType<T> = T extends Function ? T : { [K in keyof T]: InterfaceToType<T[K]> }`

#### [POSSIBLE] Export 'JSONArray' in src/utils/types.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/types.ts#JSONArray@24`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/types.ts:24-24` — `export type JSONArray = (JSONPrimitive | JSONObject | JSONArray)[]`

#### [POSSIBLE] Export 'JSONObject' in src/utils/types.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/types.ts#JSONObject@25`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/types.ts:25-25` — `export type JSONObject = {`

#### [POSSIBLE] Export 'JSONPrimitive' in src/utils/types.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/types.ts#JSONPrimitive@23`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/types.ts:23-23` — `export type JSONPrimitive = string | boolean | number | null`

#### [POSSIBLE] Export 'NotEqual' in src/utils/types.ts is not referenced anywhere in the repo
- **ID:** `unused-export:src/utils/types.ts#NotEqual@10`
- **Confidence rationale:** Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.
- **[code]** `src/utils/types.ts:10-10` — `export type NotEqual<X, Y> = true extends Equal<X, Y> ? false : true`

#### [POSSIBLE] Export 'RequiredKeysOf' in src/utils/types.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/types.ts#RequiredKeysOf@134`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/types.ts:134-134` — `export type RequiredKeysOf<BaseType extends object> = Exclude<`

#### [POSSIBLE] Export 'SimplifyDeepArray' in src/utils/types.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/utils/types.ts#SimplifyDeepArray@128`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/types.ts:128-128` — `export type SimplifyDeepArray<T> = T extends any[]`

#### [POSSIBLE] Export 'decodeURIComponent_' in src/utils/url.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/utils/url.ts#decodeURIComponent_@309`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/utils/url.ts:309-309` — `export const decodeURIComponent_ = decodeURIComponent`

#### [POSSIBLE] Export 'IsLiteralUnion' in src/validator/utils.ts is referenced only by test/example files (no production source references)
- **ID:** `unused-export:src/validator/utils.ts#IsLiteralUnion@9`
- **Confidence rationale:** Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/validator/utils.ts:9-9` — `export type IsLiteralUnion<T, Base> = [Exclude<T, undefined>] extends [Base]`

#### [POSSIBLE] Export 'ExtractValidationResponse' in src/validator/validator.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/validator/validator.ts#ExtractValidationResponse@33`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/validator/validator.ts:33-33` — `export type ExtractValidationResponse<VF> = VF extends (value: any, c: any) => infer R`

#### [POSSIBLE] Export 'ExtractValidatorOutput' in src/validator/validator.ts is exported but only used inside its own file (over-exported)
- **ID:** `unused-export:src/validator/validator.ts#ExtractValidatorOutput@187`
- **Confidence rationale:** Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out.
- **[code]** `src/validator/validator.ts:187-187` — `export type ExtractValidatorOutput<VF> = VF extends (value: any, c: any) => infer R`

### High Branch Complexity (Top 10%) (14)

#### [CONFIRMED] adapters/aws-lambda/src/handler.ts ranks in the top 10% of source files by branch complexity (71, cutoff 54; most complex function: EventProcessor.createResult, lines 357-401, fnComplexity=9)
- **ID:** `high-complexity:adapters/aws-lambda/src/handler.ts`
- **Confidence rationale:** Confirmed static branch-complexity ranking across all source files; whether high branching indicates maintenance risk or well-factored dispatch logic is a possible interpretation.
- **[metric]** (adapters/aws-lambda/src/handler.ts) `branch-complexity-top-10pct` = `71` (threshold: `54`)
- **[code]** `adapters/aws-lambda/src/handler.ts:357-401` — `  async createResult( ⏎     event: E, ⏎     res: Response, ⏎     options: Pick<HandleOptions, 'isContentTypeBinary'> ⏎   ): Promise<APIGatew`

#### [CONFIRMED] src/helper/ssg/ssg.ts ranks in the top 10% of source files by branch complexity (62, cutoff 54; most complex function: toSSG, lines 374-458, fnComplexity=22)
- **ID:** `high-complexity:src/helper/ssg/ssg.ts`
- **Confidence rationale:** Confirmed static branch-complexity ranking across all source files; whether high branching indicates maintenance risk or well-factored dispatch logic is a possible interpretation.
- **[metric]** (src/helper/ssg/ssg.ts) `branch-complexity-top-10pct` = `62` (threshold: `54`)
- **[code]** `src/helper/ssg/ssg.ts:374-458` — `export const toSSG: ToSSGInterface = async (app, fs, options) => { ⏎   let result: ToSSGResult | undefined ⏎   const getInfoPromises: Promis`

#### [CONFIRMED] src/jsx/base.ts ranks in the top 10% of source files by branch complexity (113, cutoff 54; most complex function: attributeToBuffer, lines 178-235, fnComplexity=22)
- **ID:** `high-complexity:src/jsx/base.ts`
- **Confidence rationale:** Confirmed static branch-complexity ranking across all source files; whether high branching indicates maintenance risk or well-factored dispatch logic is a possible interpretation.
- **[metric]** (src/jsx/base.ts) `branch-complexity-top-10pct` = `113` (threshold: `54`)
- **[code]** `src/jsx/base.ts:178-235` — `export const attributeToBuffer = ( ⏎   buffer: StringBuffer, ⏎   prefix: string, ⏎   key: string, ⏎   v: unknown, ⏎   tag?: string ⏎ ): void`

#### [CONFIRMED] src/jsx/dom/intrinsic-element/components.ts ranks in the top 10% of source files by branch complexity (72, cutoff 54; most complex function: documentMetadataTag, lines 58-256, fnComplexity=49)
- **ID:** `high-complexity:src/jsx/dom/intrinsic-element/components.ts`
- **Confidence rationale:** Confirmed static branch-complexity ranking across all source files; whether high branching indicates maintenance risk or well-factored dispatch logic is a possible interpretation.
- **[metric]** (src/jsx/dom/intrinsic-element/components.ts) `branch-complexity-top-10pct` = `72` (threshold: `54`)
- **[code]** `src/jsx/dom/intrinsic-element/components.ts:58-256` — `const documentMetadataTag = ( ⏎   tag: string, ⏎   props: Props, ⏎   preserveNodeType: PreserveNodeType | undefined, ⏎   supportSort: boolea`

#### [CONFIRMED] src/jsx/dom/render.ts ranks in the top 10% of source files by branch complexity (241, cutoff 54; most complex function: build, lines 605-823, fnComplexity=83)
- **ID:** `high-complexity:src/jsx/dom/render.ts`
- **Confidence rationale:** Confirmed static branch-complexity ranking across all source files; whether high branching indicates maintenance risk or well-factored dispatch logic is a possible interpretation.
- **[metric]** (src/jsx/dom/render.ts) `branch-complexity-top-10pct` = `241` (threshold: `54`)
- **[code]** `src/jsx/dom/render.ts:605-823` — `export const build = (context: Context, node: NodeObject, children?: Child[]): void => { ⏎   const buildWithPreviousChildren = !children && `

#### [CONFIRMED] src/jsx/signal/index.ts ranks in the top 10% of source files by branch complexity (63, cutoff 54; most complex function: createComputed, lines 232-297, fnComplexity=15)
- **ID:** `high-complexity:src/jsx/signal/index.ts`
- **Confidence rationale:** Confirmed static branch-complexity ranking across all source files; whether high branching indicates maintenance risk or well-factored dispatch logic is a possible interpretation.
- **[metric]** (src/jsx/signal/index.ts) `branch-complexity-top-10pct` = `63` (threshold: `54`)
- **[code]** `src/jsx/signal/index.ts:232-297` — `const createComputed = <T>(fn: () => T): ReadonlySignal<T> => { ⏎   let value: T ⏎   let error: unknown ⏎   let state = 0 // 0: not computed`

#### [CONFIRMED] src/jsx/utils.ts ranks in the top 10% of source files by branch complexity (66, cutoff 54; most complex function: hasUnsafeStyleValue, lines 122-167, fnComplexity=25)
- **ID:** `high-complexity:src/jsx/utils.ts`
- **Confidence rationale:** Confirmed static branch-complexity ranking across all source files; whether high branching indicates maintenance risk or well-factored dispatch logic is a possible interpretation.
- **[metric]** (src/jsx/utils.ts) `branch-complexity-top-10pct` = `66` (threshold: `54`)
- **[code]** `src/jsx/utils.ts:122-167` — `const hasUnsafeStyleValue = (value: string): boolean => { ⏎   if (!unsafeStyleValueCharRe.test(value)) { ⏎     return false ⏎   } ⏎  ⏎   let`

#### [CONFIRMED] src/router/linear-router/router.ts ranks in the top 10% of source files by branch complexity (61, cutoff 54; most complex function: LinearRouter.match, lines 44-188, fnComplexity=50)
- **ID:** `high-complexity:src/router/linear-router/router.ts`
- **Confidence rationale:** Confirmed static branch-complexity ranking across all source files; whether high branching indicates maintenance risk or well-factored dispatch logic is a possible interpretation.
- **[metric]** (src/router/linear-router/router.ts) `branch-complexity-top-10pct` = `61` (threshold: `54`)
- **[code]** `src/router/linear-router/router.ts:44-188` — `  match(method: string, path: string): Result<T> { ⏎     const handlers: [T, Params][] = [] ⏎     ROUTES_LOOP: for (let i = 0, len = this.#r`

#### [CONFIRMED] src/router/reg-exp-router/node.ts ranks in the top 10% of source files by branch complexity (54, cutoff 54; most complex function: Node.insert, lines 55-155, fnComplexity=34)
- **ID:** `high-complexity:src/router/reg-exp-router/node.ts`
- **Confidence rationale:** Confirmed static branch-complexity ranking across all source files; whether high branching indicates maintenance risk or well-factored dispatch logic is a possible interpretation.
- **[metric]** (src/router/reg-exp-router/node.ts) `branch-complexity-top-10pct` = `54` (threshold: `54`)
- **[code]** `src/router/reg-exp-router/node.ts:55-155` — `  insert( ⏎     tokens: readonly string[], ⏎     index: number, ⏎     paramMap: ParamAssocArray, ⏎     context: Context, ⏎     keys: string[`

#### [CONFIRMED] src/utils/accept.ts ranks in the top 10% of source files by branch complexity (64, cutoff 54; most complex function: getNextParam, lines 66-157, fnComplexity=23)
- **ID:** `high-complexity:src/utils/accept.ts`
- **Confidence rationale:** Confirmed static branch-complexity ranking across all source files; whether high branching indicates maintenance risk or well-factored dispatch logic is a possible interpretation.
- **[metric]** (src/utils/accept.ts) `branch-complexity-top-10pct` = `64` (threshold: `54`)
- **[code]** `src/utils/accept.ts:66-157` — `const getNextParam = ( ⏎   acceptHeader: string, ⏎   startIndex: number ⏎ ): [number, string | undefined, string | undefined, boolean] => { `

#### [CONFIRMED] src/utils/cookie.ts ranks in the top 10% of source files by branch complexity (55, cutoff 54; most complex function: _serialize, lines 184-270, fnComplexity=26)
- **ID:** `high-complexity:src/utils/cookie.ts`
- **Confidence rationale:** Confirmed static branch-complexity ranking across all source files; whether high branching indicates maintenance risk or well-factored dispatch logic is a possible interpretation.
- **[metric]** (src/utils/cookie.ts) `branch-complexity-top-10pct` = `55` (threshold: `54`)
- **[code]** `src/utils/cookie.ts:184-270` — `const _serialize = (name: string, value: string, opt: CookieOptions = {}): string => { ⏎   if (!validCookieNameRegEx.test(name)) { ⏎     thr`

#### [CONFIRMED] src/utils/ipaddr.ts ranks in the top 10% of source files by branch complexity (72, cutoff 54; most complex function: convertIPv6ToBinary, lines 158-294, fnComplexity=36)
- **ID:** `high-complexity:src/utils/ipaddr.ts`
- **Confidence rationale:** Confirmed static branch-complexity ranking across all source files; whether high branching indicates maintenance risk or well-factored dispatch logic is a possible interpretation.
- **[metric]** (src/utils/ipaddr.ts) `branch-complexity-top-10pct` = `72` (threshold: `54`)
- **[code]** `src/utils/ipaddr.ts:158-294` — `export const convertIPv6ToBinary = (ipv6: string): bigint => { ⏎   const length = ipv6.length ⏎   const sections: number[] = [] ⏎   let hasZ`

#### [CONFIRMED] src/utils/jwt/jwt.ts ranks in the top 10% of source files by branch complexity (66, cutoff 54; most complex function: verify, lines 109-207, fnComplexity=38)
- **ID:** `high-complexity:src/utils/jwt/jwt.ts`
- **Confidence rationale:** Confirmed static branch-complexity ranking across all source files; whether high branching indicates maintenance risk or well-factored dispatch logic is a possible interpretation.
- **[metric]** (src/utils/jwt/jwt.ts) `branch-complexity-top-10pct` = `66` (threshold: `54`)
- **[code]** `src/utils/jwt/jwt.ts:109-207` — `export const verify = async ( ⏎   token: string, ⏎   publicKey: SignatureKey, ⏎   algOrOptions: SignatureAlgorithm | VerifyOptionsWithAlg ⏎ `

#### [CONFIRMED] src/utils/url.ts ranks in the top 10% of source files by branch complexity (64, cutoff 54; most complex function: _getQueryParam, lines 195-290, fnComplexity=30)
- **ID:** `high-complexity:src/utils/url.ts`
- **Confidence rationale:** Confirmed static branch-complexity ranking across all source files; whether high branching indicates maintenance risk or well-factored dispatch logic is a possible interpretation.
- **[metric]** (src/utils/url.ts) `branch-complexity-top-10pct` = `64` (threshold: `54`)
- **[code]** `src/utils/url.ts:195-290` — `const _getQueryParam = ( ⏎   url: string, ⏎   key?: string, ⏎   multiple?: boolean ⏎ ): string | undefined | Record<string, string> | string`

## Warnings (1)

- `DECLARATION_FILE_SKIPPED` (adapters/deno/src/deno.d.ts): Skipped TypeScript declaration file adapters/deno/src/deno.d.ts
