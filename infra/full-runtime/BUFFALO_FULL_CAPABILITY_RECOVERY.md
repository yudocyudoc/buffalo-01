# Buffalo Full — recuperar el alcance original

Corte inicial: PR #127, después de la comparación Full/Directo V2. No autoriza nuevas inferencias ni mutaciones de modelos comerciales.

## Decisión de dirección

A/E es un banco de ensayo de solo lectura, no el producto. El objetivo vuelve a ser la hoja de ruta original: generar, editar, simular, analizar, documentar, visualizar, calibrar, comparar y reabrir proyectos con los motores originales. No reconstruir los motores con un LLM. Integrar por familias y probar cada herramienta con su contrato, dependencias y estado real. No retirar Seldon por no uso en dos casos. No convertir toda la arquitectura en un clasificador de afirmaciones.

## Inventario del proveedor de la versión amplia de Buffalo (25 herramientas; no el commit fijado por la publicación)

| Familia | Herramientas originales | Trabajo pendiente en Buffalo Full |
|---|---|---|
| Lectura y corridas | get_current_model, read_model_section, get_run_info, get_variable_data, get_feedback_information | Conservar rutas probadas; combinar datos exactos y hechos calculados, comprobar identidad por revisión. |
| Discusión y explicación | discuss_model_with_seldon, discuss_model_across_runs, generate_ltm_narrative, discuss_with_mentor | Tres primeras disponibles en A/E (Seldon y LTM no necesariamente ejercitados); mentor fuera de ese techo. Validar cada contrato original con evidencia; probar crítica iterativa separada. |
| Construcción | generate_quantitative_model, generate_qualitative_model | Ya existen controles de integración anteriores; probar ciclo completo en proyecto privado. |
| Edición y simulación | update_model, edit_variables, edit_relationships, edit_specs, edit_modules, run_model | En modo modelo original; no habilitar en corridas congeladas. Validar modificaciones en ramas/revisiones de laboratorio, simulación y contraste. |
| Representación | create_visualization, draw_causal_loop_diagram | Integrar entrega al cliente, identidad de datos, formatos, errores y artefactos; no confundir dibujo con simulación. |
| Archivos y conocimiento | read_file, write_file, edit_file, search_documents | Lectura disponible en A/E; validar escritura aislada, búsqueda e identidad de documentos por proyecto. |
| Medios | generate_image, view_media | Validar proveedor, formatos, límites y aislamiento; no asumir valor científico. |

## Motores originales (21 directorios) y perfiles

- Matemáticos/causales: causal-chains, causal-decoder, predprey, recursivecausal.
- Modelado: qualitative, qualitative-experimental, qualitative-zero, quantitative, quantitative-experimental, quantitative-mentor, quantitative-sdcode.
- Interpretación: seldon, seldon-ile-user, seldon-mentor, seldon-experimental, ltm-narrative, generate-documentation.
- Pruebas: test-agent-build, test-agent-converse, test-agent-discuss, test-simlin-agent. No tratar sus rutas como capacidad comercial.
- Perfiles: merlin, socrates, themis, athena_CLD, athena_SFD. Mantener disponibilidad original por modo, estado y permisos.

Calibración, payoffs, optimización, sensibilidad y assemblies son herramientas definidas por el cliente según el prompt original de Merlin; no aparecen como built-ins. Inventariar protocolos reales del cliente y dependencias antes de implementar adaptadores; no inventar resultados. Simlin/PySD, unidades, formatos y evaluaciones originales también deben estar cubiertos.

## Orden de integración (no un nuevo calendario de investigación)

1. BRG v7: registrar y ejecutar los hallazgos de adquisición y cierre, mantener los contratos históricos. Separar invariantes de ejecución, matemáticos y científicos de heurísticas de calidad.
2. Laboratorio analítico: reutilizar el mismo WebSocket, habilitar y probar todas las herramientas de lectura e interpretación originales, incluido mentor; LTM narrativo con datos de la corrida correcta. Añadir una ruta de cierre supervisado separada de los pilotos congelados: hipótesis -> hechos -> contraste -> pregunta específica -> revisión; publicar solo afirmaciones verificadas como tales, límites explícitos y cobertura aparte. No imponer consulta indiscriminada a todos los motores en cada vuelta. Evaluar Seldon obligatorio y crítico, no inferir superioridad por disponibilidad. BRG-09 ya tiene actividad y dominancia separadas; conectar las comprobaciones de bajo nivel al contrato comparativo para errores reales de A/E.
3. Laboratorio de modelos: generación cuantitativa/cualitativa, edición, unidades, validación, simulación, extremos y sensibilidad; revisión nueva por intervención; mantener base inmutable. Reutilizar evaluación upstream y pruebas del runtime ya realizadas.
4. Representación, documentación, mentoría, archivos, búsqueda, medios; verificar engines de REST que no son herramientas de Merlin. Calibración y optimización según contratos reales del cliente. Integrar otros perfiles CLD/SFD.
5. Recorrido de producto completo: construir -> validar -> simular -> comparar -> explicar -> revisar -> modificar -> volver a simular -> guardar -> reabrir. Registrar evidencia y nuevos contraejemplos en BRG; ninguna regresión previa se descarta. Cada familia necesita contrato real, prueba positiva, negativa y recibo; catálogo no equivale a soporte funcional. Activación comercial separada.

## Frontera de este corte

Inventario y nueva regla BRG, no incorporación funcional de todos los motores. Se preserva el release comercial anterior; ninguna admisión se reactiva. Los 25 nombres y 21 directorios provienen del árbol amplio de Buffalo, no de una estimación de soporte; distinguirlos del commit fijado por la publicación (véase auditoría posterior). Cada nueva fase debe actualizar el estado con evidencia reproducible y declarar explícitamente cualquier herramienta pendiente.

## First analytic-lab integration

Separate offline-only mode, with the original read-only saved runs and fresh local quote registry: adds native mentor to the existing analytical tool ceiling, exercises the original LTM narrative and mentor engine on A, and Seldon as a targeted critique after a deterministic contradiction on E. V2 facts unchanged. Additional structured checks validate full-grid cycle activity counts and rounded trajectory endpoints; absent cycles and partial intervals are not silently interpreted as inactive. Kind-specific fields are checked in this mode before structured closure. The controlled provider exercises repeated generation/consumption and records exact history, not autonomous model reasoning. Other tools and commercial plans remain unchanged. Still pending: general-purpose iterative prose review, pre-display finalization in the product UI, actual real-provider efficacy, model-building/simulation and remaining original capability families.

## B1.1 — writable model laboratory (implementation; CI adjudication pending)

Source: PR #127 HEAD fb838c1fc81f1c60ea35b7b7806175b92918a424. New `model-lab-client.mjs` connects the original WebSocket client callbacks to optimistic model revision saves and the existing project-native Simlin/LTM endpoint. Each run uses a fresh UUID and a verified persisted revision. The same client reads exact historical run identities, returns bounded samples to the original variable-data tool, and retrieves feedback only for one run of the current revision. No automatic rerun on failed/ambiguous writes, no fabricated units check, no mixed-run feedback. The caller remains responsible for trusted project authorization; this is a compatible client module, not a new public endpoint or a completed UI. Limit: 50 runs in listing, up to 8 selected for variable data; cross-run causal feedback and exhaustive model/prose validation are not implemented here.

The existing isolated Full runtime CI now exercises a new controlled-provider turn on the original armsRace model: run baseline, modify a real parameter with original Merlin edit_variables, run a new revision, acquire both series and revised feedback, persist journal, restart storage and recover both runs and conversation. Independent Euler recurrence checks all 401 samples per trajectory; negative controls reject stale model, mixed-revision feedback, absent variable and another project's run. The eight local fixture reservations are not commercial permissions. This is an integration control, not reproduction of Schoenberg or proof of autonomous scientific improvement.

Reference status: DOI 10.1002/sdr.70046, published code isee-systems/sd-ai@4f48ddd8360b115dd2a29cdb8079bcce64634b52 (MIT). Full article and reported 392.6 MB supplement not yet recovered; exact published case, calibration data and trace remain blocked. Calibration/payoffs, sensitivity, optimization, assemblies, complete capability matrix and B2 agent efficacy remain pending. Do not infer product-level coverage from this increment.

## B1.1 observed verification — 2026-12-02

Commit 48201baa9e37f6d7491f30ab67c41b61e598aad8, all eight PR workflows passed. [Native Full runtime log](https://github.com/yudocyudoc/buffalo-01/actions/runs/46954818508/job/143725993363): 98/98 tests, `BUFFALO_B1_NATIVE_MODEL_LAB_REOPENED`, revisions 1 and 2, two 401-point Euler trajectories, controlled provider, zero commercial calls. This is evidence for the stated integration control, not efficacy or publication reproduction.

## B1.2a — deterministic sensitivity candidate (CI pending)

The publication-pinned Merlin prompt documents `create_sensitivity_analysis` with grid/Sobol/Latin hypercube and incremental distributions, and `run_sensitivity`. These are client-side contracts; the actual Stella implementation and exact registered schemas remain unavailable. This increment implements a strictly bounded mathematical subset: one scalar literal auxiliary, two to sixteen equally spaced incremental values, flat scalar Euler models, finite aligned output, no current-model mutation. It uses the existing SD-JSON/XMILE and PySD 3.14.0 route, not a new solver. Every scenario has a UUID, exact model, hash, parameter and trajectory; the base model and optional saved revision are bound by digest. Unsupported methods, ambiguous variables, nonconstant parameter, unsupported specs and over-limit requests are rejected.

The existing network-disabled image test writes a full synthetic Inventory grid report to the CI artifact; the native B1 lab also runs three scenarios from its recovered revision and checks all samples against independent Euler recurrence, including middle-grid comparison with the saved Simlin trajectory. The latter reports summary and IDs in logs, not a durable product sensitivity store. No new inference reservations or public endpoint. The candidate is deliberately **not registered with Merlin** until dynamic-tool contract, error behavior and durable results are validated. No claim of full Stella sensitivity support, calibration, optimizer, probability or Schoenberg reproduction. Pending: actual CI results, native scenario artifacts and project-scoped persistence, dynamic tool registration, other distributions and calibration/payoffs/optimization.

## B1.2a observed verification — 2026-12-02

Commit 88318504e74cc159bd741aeac4a39feab102cfef: eight workflows passed. [Native runtime](https://github.com/yudocyudoc/buffalo-01/actions/runs/46957999448/job/143737672051) 103/103, marker BUFFALO_B1_PYSD_SENSITIVITY_GRID, final Our Weapons values 16.988526382986137 / 22.104875569005824 / 28.587587447713265 for margins 0.05 / 0.1 / 0.15, 401 samples each, middle agrees with stored Simlin run. No commercial calls.

## B1.2b — durable sensitivity report (CI pending)

Private project endpoint GET /project/sensitivity (paginated) and GET/PUT /project/sensitivity/{analysis_id}. Immutable completed grid reports, 512 KiB limit, exact revision/model bytes and hash, scenario reconstruction from a shared runtime-neutral contract, unique scenario IDs within a report, full finite aligned output grid, recorded PySD implementation digest. Same bytes under same ID acknowledge; changed bytes conflict. Reports are client-reported results, not server-certified numerical truth; the deterministic reference tests remain separate. IDs identify scenarios in a report, not ordinary /project/runs records. No public route, no inference, no mutation of the baseline or earlier runs. The client saves only after complete computation and reopens by exact revision; no automatic retry or recomputation on storage failure. The offline integration saves actual PySD results, exercises duplicate/conflict, wrong/missing parent, invalid time, oversized body and project isolation, then restarts the DO and reloads all bytes. Dynamic-tool registration, plan editing, broader distributions, calibration/payoffs and optimization remain pending. Exact Stella schemas and paper supplement still unavailable.

## B1.2b observed verification — 2026-12-02

Commit 7647c2fa6a2844fad4765fc50b5350fc5be91b94: all eight PR workflows passed. [Native CI](https://github.com/yudocyudoc/buffalo-01/actions/runs/46959367123/job/143742674049) 105/105, marker BUFFALO_B1_SENSITIVITY_REPORT_REOPENED, analysis 10ee855c-518c-498f-a7d7-04420e14a515 revision 2, three scenarios, zero commercial calls.

## B1.2c — bounded dynamic sensitivity tools (CI pending)

The existing DynamicToolProvider and WebSocket protocol now have a compatible client adapter. It registers create_sensitivity_analysis, list_sensitivity_analyses, run_sensitivity and Buffalo-specific get_sensitivity_report. The names/fields follow the documented Stella interface where possible, not its inaccessible exact schema. One-dimensional incremental grid only; explicit index and output names, no plotting, edit, persisted definitions or broader distributions. Completed reports are durable. Agent sees actual calculated summary statistics and exact report/model/run identities; complete series remain in the report. No model mutation. At most four plans and sixteen scenario attempts per adapter; a started plan cannot be replayed automatically, including after ambiguous storage failure. Per-session definitions and budget are not a project-wide compute quota.

Transport opt-in FULL_SENSITIVITY_TOOLS defaults absent/false, does not widen saved-run or comparison lanes; normal deployment templates and prior grants unchanged. Offline local lab alone opts in, using six additional controlled planner reservations (14 total, no commercial calls). Integration uses real PySD and persisted revision; scripted Merlin receives computed summaries and a repeated-plan error through the original protocol. Restart recovers the report and journal; controls reject unsupported methods, missing report, replayed call ID, stale session model and unoffered dynamic tools. This is controlled integration, not autonomous efficacy or full Stella parity. Product UI, general compute limits, plan editing, plotting, calibration, payoffs and optimization remain pending.

### B1.2c CI correction — 2026-12-02

Failed HEAD 382eacbe3ecb7943ba69d629950b3ef45eb05be5, [native integration log](https://github.com/yudocyudoc/buffalo-01/actions/runs/46960506642/job/143746849633): seven of eight workflows passed; native integration failed at the first scripted sensitivity planner response, before any dynamic tool execution. The fixture destructured the selected function instead of invoking it (TypeError: function is not iterable at test-sensitivity-tools.mjs:41). The prior lab and persisted sensitivity report markers were present. Corrected only the scripted dispatch to `steps[turn++]()`; all existing assertions, scenario limits, storage and provider boundaries unchanged. New CI required; B1.2c is not yet verified.

## B1.2c observed verification — 2026-12-02

Corrected commit ced717fe0e8d30ac46c842a09597318e0120d3bd, all eight workflows passed. [Native CI](https://github.com/yudocyudoc/buffalo-01/actions/runs/46963062674/job/143756231051): 106/106 tests; expected SENSITIVITY_PLAN_ALREADY_ATTEMPTED error; BUFFALO_B1_MERLIN_DYNAMIC_SENSITIVITY_REOPENED, revision 2, three scenarios, controlled provider, zero commercial calls. No autonomous efficacy claim.

## B1.2d1 — calibration observation and payoff mathematical contract (CI pending)

The publication-pinned Merlin documentation defines load_calibration_data, create_payoff, edit_payoff, list_payoffs and automatic calibration weights; the exact Stella weighting and file-loader implementation remain unavailable. Buffalo starts with a distinct explicitly named equal_variable_scaled_mse objective, not Stella equivalence. The trusted caller supplies JSON observation bytes and provenance label (external_supplied or synthetic_control, not independently authenticated), exact model revision and digest. Require exact variable names and declared matching units/time units, finite common observation times/values, no interpolation, omission, implicit conversion or invented data. At least two observations, at most 2001, at most eight variables and 256 KiB input. Payoff covers every observed variable once with explicit positive fixed scales; no inferred weights. Score = mean across variables of mean across sampled times of squared residual / scale squared. Returns residuals, component raw and scaled MSE, source/payoff/report digests, and every tied minimum among evaluated candidates. No model mutation, solver invocation, optimization or validation claim.

The unit tests use analytic Inventory/Demand fixtures, check ties and rejected inputs, including numeric overflow. The full integration scores an already recovered real PySD sensitivity report against six independently computed synthetic armsRace observations at known margin 0.1, verifies all candidate scores against recurrence and checks the known candidate wins. This is a recovery/control experiment, not measured external data or proof of identifiability. No new inference, endpoints or BRG. Pending actual CI, project persistence for observations/payoffs/evaluations, trusted file intake and dynamic registration, independent measured data, general optimization and paper replication.

## B1.2d1 observed verification — 2026-12-02

Commit 98850b85f6426648d3d326d74f9dd3a013998674: 8/8 workflows passed, [native CI](https://github.com/yudocyudoc/buffalo-01/actions/runs/46965093621/job/143763663145) 111/111, BUFFALO_B1_CALIBRATION_PAYOFF_CONTROL; synthetic control scores 0.0666909217280601 / 0 / 0.10220797557756178 at 0.05 / 0.10 / 0.15. Known candidate recovered, zero commercial calls. This is not an empirical fit or global identification.

## B1.2d2 — durable calibration records (CI pending)

Three separate immutable project-scoped record types: datasets (exact supplied JSON text and source digest, bound to historical model), payoffs (definition and dataset-record digest), evaluations (references to saved sensitivity and payoff records; server computes scores and residuals from saved inputs). GET/PUT /project/calibration/{datasets|payoffs|evaluations}/{UUID}, paginated GET collection; no public endpoint. Reject client-supplied evaluation fields, missing/mismatched parents, cross-revision evaluation and conflicting overwrites. Deterministic byte-identical replay acknowledges; no automatic solver or inference call. 512 KiB request and 1 MiB record limits, no chunking in this increment. Host client verifies record digest on read. Existing numerical evaluator reused; record identity is not external source authenticity or certification of underlying client-reported PySD trajectories. Integration saves actual synthetic-control evaluation, exercises invalid references and project isolation, then restarts Miniflare and reloads all records. No additional planner calls or BRG changes. Trusted file upload UI and dynamic calibration tools still pending. The source text is preserved as UTF-8 JSON text, not arbitrary binary files; no claim of exact Stella schema or weighting.

## B1.2d2 observed verification — 2026-12-02

Commit a12f5528834c43fe0eb966677831f3299e6c1247: 8/8 workflows passed, [native CI](https://github.com/yudocyudoc/buffalo-01/actions/runs/46966711390/job/143769591792) 111/111, BUFFALO_B1_CALIBRATION_RECORDS_REOPENED; three immutable records recovered on revision 2 with synthetic control score zero; no commercial calls.

## B1.2d3 — dynamic calibration on authorized records (CI pending)

Compatible client tools load_calibration_data, create_payoff, list_payoffs, evaluate_calibration_grid and get_calibration_evaluation. Last two are Buffalo extensions; load selects a host-supplied persisted UUID rather than Stella's file dialog or integer run ID. Explicit host grant binds dataset, fixed scales, permitted sensitivity reports and optionally existing evaluation IDs. No model-generated observations, file upload, arbitrary weights, model mutation, new simulation or optimizer. Raw observation text is never included in tool replies; source metadata and calculated summary components are included. Definitions are persistent, session listing only for new payoffs. Four payoff attempts, eight distinct evaluation attempts per adapter; no automatic replay. Server recalculates the score from immutable sources. FULL_CALIBRATION_TOOLS opt-in defaults off and does not extend saved-run/comparison lanes. Controlled integration uses the original WebSocket on the recovered synthetic dataset, verifies scores and rejects ungranted report, then restarts and retrieves the report and journal. Additional negative controls for changed scale, ungranted dataset/evaluation, raw input, replay and stale model. Seven local controlled planner reservations beyond prior fourteen, no commercial calls. This tests protocol and mathematical integration, not independent empirical fit, autonomous efficacy or Stella parity. Pending CI, measured-data intake UI, payoff editing, conventional run-info/visualization integration, optimization and remaining B1/B2 scope.

## B1.2d3 observed verification — 2026-12-02

Commit a063d69f892b8f82f6d10bd167fded02e83eada8: 8/8 workflows passed, [native CI](https://github.com/yudocyudoc/buffalo-01/actions/runs/46970185133/job/143782331497) 112/112, BUFFALO_B1_MERLIN_DYNAMIC_CALIBRATION_REOPENED; evaluation 277bd2c3-020b-4178-a30d-6ac10b43832d revision 2, score zero, controlled provider, zero commercial calls.

## B1.2e1 — bounded scalar calibration optimization (CI pending)

The pinned Merlin documentation specifies Powell, which is not yet reproduced. This explicitly different first increment uses deterministic golden-section scalar minimization over one bounded literal auxiliary, with endpoint evaluations, adaptive interior evaluations, 4–32 simulator-call budget and explicit interval tolerance. The usual interval-contraction interpretation requires unimodality; no global optimum or identifiability guarantee. Budget exhaustion and floating-point resolution have distinct termination reasons; exact ties retain all best evaluated candidates. Invalid or failed evaluations abort rather than silently imputing a score. Shared scenario primitive and shared objective extracted from verified sensitivity and payoff paths, no new solver. Uses stored dataset and payoff identities, exact units/times and fixed scales; rejects incompatible source or unsupported plan before simulation. Full in-memory trace retains each candidate model, trajectory, score, residuals and implementation hashes. No model mutation, persistent optimizer report, dynamic tools or inference calls in this increment.

Unit tests exercise off-grid quadratic, boundary optimum, tie, budget, invalid bounds and objective failure. Offline integration uses the previously stored armsRace synthetic control and real PySD, searches [0.06,0.17] without placing the known 0.10 as an initial candidate, compares each evaluated score against independent Euler recurrence, expects recovery within 1e-5, and checks original model/dataset/payoff unchanged. This is a control, not proof of Powell equivalence, empirical model validity, general optimization or autonomous reasoning. Next: verify CI then durable optimization trace and dynamic tool contract, without expanding commercial or BRG permissions.

## B1.2e1 observed verification — 2026-12-02

Commit d0cb7dd45458f13c96882e11433f65762a1835fc: 8/8 workflows passed, [native CI](https://github.com/yudocyudoc/buffalo-01/actions/runs/46971854753/job/143788437724) 116/116, BUFFALO_B1_BOUNDED_OPTIMIZATION_CONTROL; 24 evaluations of 28 allowed, interval [0.09999735572154592,0.10000462748729462], best 0.10000013328890368 with score 5.848719623058517e-13. Synthetic control, no commercial calls.

## B1.2e2 — durable optimization trace and deterministic replay (CI pending)

Private project GET/PUT /project/optimization/{UUID} and paginated collection. Complete immutable optimization report bounded to 1 MiB, stored with exact historical model and dataset/payoff identities. Shared runtime-neutral input validation. The server independently recomputes each residual and score from the supplied trajectories and replays the deterministic scalar search; rejects altered candidate order, models, hashes, time grid, run IDs, scores, termination or winner. Valid same-byte replay acknowledges; changed valid report conflicts. No rerun of PySD, no new inference, no model mutation. Simulator and optimizer implementation hashes are recorded claims, not an attestation of execution; this verifies consistency of the supplied trajectory evidence, not its physical correctness or external authenticity. Host client checks body digest, parent identity and replay on retrieval. Offline test persists the actual PySD trace, exercises falsified scores/search/scenarios, missing or wrong parents, isolation and size, restarts storage and compares complete records. No commercial or BRG changes. Next: dynamic optimizer tools; still not Powell, multidimensional optimization, external empirical validation or global optimality.

## B1.2e2 observed verification — 2026-12-02

Commit a016b7011e73802d7d41a94aae90fbdd038f8597: 8/8 workflows passed, [native CI](https://github.com/yudocyudoc/buffalo-01/actions/runs/46973011250/job/143792668465) 116/116, BUFFALO_B1_OPTIMIZATION_TRACE_REOPENED; revision 2, 24 candidates, interval_tolerance, best 0.10000013328890368 / 5.848719623058517e-13. Server recomputed objective and adaptive search, not PySD trajectories; zero commercial calls.

## B1.2e3 — dynamic bounded optimization tools (CI pending)

Original WebSocket client tools create_optimization, list_optimization_analyses and run_optimization with Buffalo-specific get_optimization_scope and get_optimization_report. Explicit separate FULL_OPTIMIZATION_TOOLS opt-in, disabled by default and excluded from previous comparison lanes. Host grant fixes stored dataset/payoff IDs and digests, scalar parameter, enclosing bounds, minimum tolerance and maximum simulation attempts. Up to four session-local plans, conservative reservation of each entire plan budget before computation (no refund or automatic retry), report returned only after server replay and durable save. Current model revision and exact content checked at dispatch; no tool to apply winning parameter. Only explicitly granted historical report IDs or results of this adapter can be retrieved, and sources/plan must match the grant. No general compute quota or transaction lock spanning the solver; an intervening concurrent edit would leave a historical result rather than modify the newer model. No edit_optimization or automatic active index yet.

Controlled test uses the already verified synthetic control, repeats the mathematical search with real PySD through Merlin's original dynamic-tool protocol, compares complete search trace, tests denied bounds/tolerance/budget/payoff/report/replay/stale model, verifies no model change, then reopens report and conversation after restart. Seven additional local controlled planner reservations (28 total); no commercial calls or BRG changes. CI pending. This remains a scalar golden-section calibration search, not Powell, general optimization, empirical validation or autonomous agent efficacy. Before B2, inventory remaining original tools and actual Schoenberg reproduction blockers; do not claim full B1 closure.

## B1.2e3 observed verification — 2026-12-02

Commit 08c863777bed080470c042c76afbf056e11d9feb: 8/8 workflows passed, [native CI](https://github.com/yudocyudoc/buffalo-01/actions/runs/46986069574/job/143840003128) 117/117, BUFFALO_B1_MERLIN_DYNAMIC_OPTIMIZATION_REOPENED, revision 2, 24 evaluations, interval_tolerance, best 0.10000013328890368 / 5.848719623058517e-13, controlled provider, unchanged model, zero commercial calls.

## B1 coverage audit — 2026-12-02

See [BUFFALO_B1_CAPABILITY_MATRIX.md](BUFFALO_B1_CAPABILITY_MATRIX.md). Correction to initial inventory terminology: the 25 tools/21 engine directories/five profiles refer to the current broader source tree, not the publication-pinned reference, which registers 19 tools, has 18 engine directories and two profiles. Distinguish the two goals; B1 remains open. First next implementation: original create_visualization deterministic comparison path, with explicit WS artifact handling and persisted source identity, before AI-custom or wider capability activation. No runtime or BRG changes in this audit.
