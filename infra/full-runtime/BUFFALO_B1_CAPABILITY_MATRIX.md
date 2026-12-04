# Buffalo B1 — matriz de recuperación funcional

Corte: 2026-12-02, PR #127, HEAD 08c863777bed080470c042c76afbf056e11d9feb (8/8 workflows; 117/117 tests del job native). [CI de referencia](https://github.com/yudocyudoc/buffalo-01/actions/runs/46986069574/job/143840003128).

## 1. Dos referencias, dos objetivos

* Reproducción publicada: DOI 10.1002/sdr.70046 y [isee-systems/sd-ai@4f48ddd](https://github.com/isee-systems/sd-ai/tree/4f48ddd8360b115dd2a29cdb8079bcce64634b52). Al inspeccionar su BuiltInToolProvider.js se cuentan **19 herramientas registradas**, no 25; write_file y edit_file están comentadas. Árbol: 18 directorios de motores, incluidos dos de prueba; perfiles Merlin y Socrates. El prompt describe 15 herramientas de cliente (abajo), no demuestra que el código de Stella que las implementa esté en este árbol.
* Recuperación del producto: [Buffalo en este corte](https://github.com/yudocyudoc/buffalo-01/tree/08c863777bed080470c042c76afbf056e11d9feb). Su BuiltInToolProvider.js registra 25 herramientas y cinco perfiles; 21 directorios de motores, cuatro de prueba. Seis incorporaciones respecto del catálogo fijado: draw_causal_loop_diagram, write_file, edit_file, search_documents, generate_image, view_media. También quantitative-sdcode y dos motores de prueba adicionales. No atribuir automáticamente los cambios de implementación a una adaptación de Buffalo: su origen histórico no fue reconstruido.
* La recuperación de la versión amplia no sustituye la reproducción publicada. El artículo completo/suplemento, caso exacto, datos de calibración, versiones y secuencia de herramientas siguen sin recuperarse. El control armsRace es independiente y sintético. No etiquetarlo como réplica de Schoenberg.

## 2. Lectura de las matrices

M = Merlin; S = Socrates; T = Themis; AC = Athena CLD; AS = Athena SFD. Los modos de herramientas son los declarados en los factories del **corte Buffalo**, no una extrapolación al código publicado. La disponibilidad efectiva requiere intersección de modo, perfil, estado del modelo, permisos, capacidades cliente, gateway y backend. SFD admite M/S/T/AS y CLD M/S/AC; solo Merlin tiene can_write_to_local_sandbox:true en esos cinco perfiles. El catálogo y la inicialización de los cinco están probados; el comportamiento no. M es el agente ejercitado en el laboratorio de modelos y los nuevos adaptadores. No atribuir sus pruebas a otros perfiles.

Evidencia offline: **I** = integración ejecutada en un recorrido controlado; **R** = ruta/contrato o lectura probados, sin recorrido integral de esa capacidad; **C** = catálogo/código presente, sin integración positiva localizada; **B** = bloqueada por la frontera del gateway o dependencia; **P** = pendiente de implementación compatible. Los estados se refieren a la capacidad descrita, no al producto completo. La evidencia real significa una respuesta de proveedor real previamente archivada, no que PySD o Simlin sean simuladores ficticios en I. “—” significa sin recibo real específico adjudicado en esta revisión; no prueba inexistencia de un ensayo histórico. Las pruebas controladas no demuestran calidad de decisiones autónomas.

Fuentes de evidencia:
- N: job native arriba; FULL_ORIGINAL_EDIT_TOOLS / FULL_EDIT_TOOLS, FULL_ORIGINAL_EDIT_AND_PYSD_SERIES, FULL_ORIGINAL_AGENT_GENERATE_EDIT_SIMULATE, FULL_ORIGINAL_EDIT_CONFIRMED_AND_PROJECT_REOPENED_OFFLINE; test-engine.mjs, simulation-fixture.mjs, test-model-lab.mjs.
- Q: mismo job; FULL_ORIGINAL_QUANTITATIVE_REST_AND_PYSD_OFFLINE, FULL_QUALITATIVE_FROZEN_SMOKE_VERIFIER_OFFLINE, FULL_ORIGINAL_CLD_REST_MERLIN_AND_PROJECT_REOPENED_OFFLINE; test-qualitative.mjs (cinco casos upstream distintos más un control repetido).
- L: FULL_LTM_MATRIX, FULL_NATIVE_SIMLIN_ARMS_RACE_MAIBAB_REOPENED_ORIGINAL_MERLIN_TOOLS, FULL_LTM_NARRATIVE_BASS_AND_JOINT_DOMINANCE_REOPENED; test-native-ltm*.mjs; baseline de fidelidad archivado.
- S: FULL_ORIGINAL_SELDON_PERSISTED_COMPARISON en tres engines; laboratorio analítico previo del documento de recuperación; no trasladar la evidencia REST a un perfil agente no probado.
- D: test-document-project-model.mjs (tres configuraciones de documentación y persistencia de revisiones, proveedor controlado).
- A: BUFFALO_B1_* del job native actual y registros de B1.2a–e3 en BUFFALO_FULL_CAPABILITY_RECOVERY.md.
- E: test-rest.mjs: predprey generado y rechazo sin autenticación; en el job image se exige catálogo con causal-chains; en native causal-chains/causal-decoder figuran no disponibles. Un catálogo no certifica ejecución de sus motores.
- REAL-Q: [archivo quantitative-45551954016](evidence/quantitative-45551954016/README.md). Falló verificador v1; replay v2 PASS; trayectoria/intervención de un modelo sintético con recibo real, no una generación general fiable.
- REAL-L: [archivo ltm-fidelity](evidence/ltm-fidelity/README.md). 30 afirmaciones seleccionadas: narrativa 11 soportadas, 3 contradichas, 1 no verificable; texto final 5/7/3. No extrapolar a exactitud general ni declarar la mejora de B2.
- REAL-AE: comparación Full/Direct V2 histórica (runs 46819099247 y 46820232697) no demuestra efecto incremental de Seldon: cero usos. Revisar recibos antes de usarla como evidencia específica de cualquier herramienta. No hay nueva inferencia en esta auditoría.

## 3. Herramientas integradas (25 en Buffalo)

Columna “ref.”: sí = registrada en el commit publicado; + = incorporación al catálogo amplio. Gateway G = modelo general, R = corridas guardadas, C = comparación, AL = laboratorio analítico. Restricciones adicionales de engineEnabled y grants siguen aplicando. Se inspeccionaron gateway.mjs, BuiltInToolProvider.js, los factories y session-client.mjs. No se modifica el techo de transporte.

| Capacidad | ref. | Modo / agente probado | Backend / frontera | Offline | Real | Limitación / acción |
|---|---|---|---|---|---|---|
| get_current_model | sí | CLD/SFD; M, sincronización de sesión | WS/SD-JSON, G/R | R N | — | No confundir sync con validación física. |
| read_model_section | sí | CLD/SFD; M SFD | original, G/R | I N | — | Secciones y límites; verificar modelos grandes/módulos. |
| get_run_info | sí | SFD; M | WS, G/R/C; Simlin/PySD | I N | — | No incluye todavía datasets/calibración/optimización en registro único. |
| get_variable_data | sí | SFD; M | WS, G/R/C; datos persistentes | I N/L | REAL-L como cadena de adquisición | Muestra 50/200; no usar como toda la malla; alias y revisión exactos. |
| get_feedback_information | sí | CLD/SFD; M SFD | WS, G/R/C; Simlin/LTM | I N/L | REAL-L | Laboratorio mutable: solo una revisión/corrida; CLD y multi-run general pendientes. |
| discuss_model_with_seldon | sí | CLD/SFD; M SFD | engine, G condicionado/R/AL | I S | REAL-AE no ejercitado | Revisar crítica, no asumir utilidad por disponibilidad. |
| discuss_model_across_runs | sí | SFD; M alcance comparativo | engine, R/C | I S | — | No cubre el laboratorio mutable general ni toda inferencia causal. |
| generate_ltm_narrative | sí | SFD; M | engine, G/R | I L | REAL-L | Narrativa puede contradecir scores; conservación de evidencia no resuelve B2. |
| discuss_with_mentor | sí | CLD/SFD; M SFD | engine, AL | I S (control AL previo) | — | Falta conversación educativa de S/AC/AS y acceso integrado al laboratorio general. |
| generate_quantitative_model | sí | SFD; M | REST/WS, engine G | I N/Q | REAL-Q | No valida generalidad, unidades/extremos ni variantes. |
| generate_qualitative_model | sí | CLD; M | REST/WS, engine G | I Q | — (smoke real previo inconcluso; no adjudicado) | Requiere CLD→SFD y evaluación causal. |
| update_model | sí | CLD/SFD; M SFD | WS, G, revisión optimista | I N | — | Verificar ediciones completas y negativos por modo. |
| edit_variables | sí | CLD/SFD; M SFD | WS, G, revisión optimista | I N | — | Literal probado; unidades, arrays y relaciones complejas pendientes. |
| edit_relationships | sí | CLD/SFD; M SFD | WS, G | I N | — | Falta recorrido CLD y causalidad física. |
| edit_specs | sí | CLD/SFD; M SFD | WS, G | I N | — | Euler probado, otros métodos/errores de unidades no adjudicados. |
| edit_modules | sí | CLD/SFD; M SFD | WS, G | I N | — | Añadir/eliminar módulo temporal no equivale a resolver arrays y conexiones intermodulares. |
| run_model | sí | SFD; M | WS, G; Simlin/PySD | I N/A | REAL-Q/REAL-L modelos guardados | No equivalencia universal integrador/formato; falta ensayos de extremos y conservación. |
| create_visualization | sí | SFD; ninguno probado en Full | original VisualizationEngine; no en gateway | B | — | Matplotlib/SVG; cinco tipos; frame visualization ignorado por session-client. Primera prioridad B1.3. |
| draw_causal_loop_diagram | + | SFD; ninguno probado en Full | original LLM→SVG; no en gateway | B | — | Separar diagrama explicado de evidencia; XML bien formado no certifica estructura; proveedor y seguridad. |
| read_file | sí | CLD/SFD; M SFD | original session/app root, G/R | I N | — | Lectura de datos de sesión; no es recuperación documental general. |
| write_file | + | CLD/SFD; solo M elegible por permiso | original sandbox, fuera del gateway | B | — | No escritura model.sdjson, no acceso fuera de sesión, exportación explícita. |
| edit_file | + | CLD/SFD; solo M elegible por permiso | original sandbox, fuera del gateway | B | — | Contrato de edición y persistencia de documentos, controles de escape. |
| search_documents | + | CLD/SFD; ninguno en Full | original RAG, fuera del gateway | B | — | Ingestión y búsqueda de fuentes, citas y aislamiento; requisito crítico para T. |
| generate_image | + | CLD/SFD; ninguno en Full | generador original + mediaStore sink, fuera del gateway | B | — | Proveedor, coste y permiso; pruebas no comerciales separadas. |
| view_media | + | CLD/SFD; ninguno en Full | original mediaStore any, fuera del gateway | B | — | Handles, tipos y aislamiento; no habilitar generación automáticamente. |

## 4. Herramientas del cliente documentadas en la referencia publicada (15)

Modo SFD para análisis/calibración/optimización/parámetros; auto_layout_model CLD/SFD. Las pruebas A usan M SFD con gateway opt-in local. No hay prueba de uso autónomo real en estas familias; las trayectorias PySD sí son reales y las observaciones son sintéticas. La columna contrato no presupone que Stella implemente exactamente el adaptador de Buffalo.

| Capacidad | Backend / modo / perfil | Offline | Real | Diferencia pendiente |
|---|---|---|---|---|
| create_sensitivity_analysis | PySD, SFD M | I A | — | Solo grid incremental escalar. |
| edit_sensitivity_analysis | cliente SFD | P | — | Definición editable antes de ejecutar; no reescribir informes. |
| list_sensitivity_analyses | cliente SFD M | I A | — | Definiciones de sesión. |
| run_sensitivity | PySD, SFD M | I A | — | Índice y outputs explícitos; no gráfico, Sobol/LHS ni otras distribuciones. |
| load_calibration_data | registros JSON, SFD M | I A | — | UUID autorizado, no diálogo ni importador arbitrario; datos no empíricos. |
| create_payoff | MSE explícito, SFD M | I A | — | Escalas autorizadas; no ponderación automática Stella ni payoff no-calibración. |
| edit_payoff | cliente SFD | P | — | Revisiones/derivación, no sobrescritura. |
| list_payoffs | cliente SFD M | I A | — | Lista de sesión; falta selección de definiciones guardadas. |
| create_optimization | sección áurea, SFD M | I A | — | No Powell, multi-parámetro, acción distinta de minimizar ni worstCase. |
| edit_optimization | cliente SFD | P | — | Edición antes de ejecutar. |
| list_optimization_analyses | cliente SFD M | I A | — | Definiciones de sesión. |
| run_optimization | PySD/sección áurea, SFD M | I A | — | 4–32 evaluaciones, índice explícito, sin aplicación automática ni visualización. |
| auto_layout_model | cliente CLD/SFD | P | — | Recuperar contrato/layout y scope de módulo. |
| get_changed_parameters | cliente SFD | P | — | Distinguir ecuación, override y escenario. |
| restore_parameters | cliente SFD | P | — | Restauración explícita y advertencia antes de borrar datos. No borrar histórico inmutable. |

Extensiones Buffalo verificadas por A: get_sensitivity_report, evaluate_calibration_grid, get_calibration_evaluation, get_optimization_scope, get_optimization_report. No contarlas como herramientas publicadas. Assemblies: Athena SFD actual exige buscarlas/insertarlas si el cliente registró tales herramientas; no hay esquema exacto localizado en el árbol fijado. Inventariar implementación, licencia y catálogo antes de diseñar un adaptador; no simular un catálogo con texto generado. No inferir una herramienta de un párrafo de instrucciones.

## 5. Motores y perfiles

| Motor | En referencia publicada | Ruta actual / evidencia | Pendiente |
|---|---|---|---|
| predprey | sí | REST E positivo/403 | Ensayo integrado, simulación y límites. |
| causal-chains | sí | Catálogo image E; ausente native | Ejecución original compilada y evaluación positiva/negativa. |
| causal-decoder | sí | Ausente native | Dependencias, entrada/salida y prueba. |
| recursivecausal | sí | Catálogo native | Contrato y ejecución. |
| quantitative | sí | I N/Q; REAL-Q | Robustez y unidades. |
| quantitative-mentor | sí | Catálogo native | Contrato original y caso propio. |
| quantitative-experimental | sí | Catálogo native | Caso propio y limitaciones. |
| quantitative-sdcode | no | Catálogo native | Contrato, seguridad del código y caso propio. |
| qualitative | sí | I Q | Casos reales / CLD→SFD. |
| qualitative-zero | sí | Catálogo native | Caso propio. |
| qualitative-experimental | sí | Catálogo native | Caso propio. |
| seldon | sí | I S | Aporte incremental por B2. |
| seldon-mentor | sí | I S REST | Perfil y conversación original. |
| seldon-ile-user | sí | I S REST | Perfil y conversación original. |
| seldon-experimental | sí | Catálogo native | Caso propio. |
| ltm-narrative | sí | I L; REAL-L | Crítica, validez causal, cierre B2. |
| generate-documentation | sí | I D | Recorrido común con modelo y salida al usuario. |
| test-agent-build | sí | Oculto | Solo prueba. |
| test-agent-discuss | sí | Oculto | Solo prueba. |
| test-agent-converse | no | Oculto | Solo prueba. |
| test-simlin-agent | no | Oculto | Solo prueba. |

| Perfil | Ref. | Modo / bucle actual | Evidencia offline | Evidencia real y pendiente |
|---|---|---|---|---|
| Merlin | sí | CLD/SFD SDK; permiso de escritura | N/Q/L/S/A | REAL-Q/REAL-L en rutas acotadas; no eficacia autónoma. |
| Socrates | sí | CLD/SFD manual; sin escritura | Inicialización N | —; mentoría, detenerse ante pregunta, construir tras consentimiento. |
| Themis | no | SFD SDK; sin escritura | Inicialización N | —; evidencia documental, series observadas, hipótesis, extremos/LTM. |
| Athena CLD | no | CLD manual; sin escritura | Inicialización N | —; referencia conductual e hipótesis mínima. |
| Athena SFD | no | SFD manual; sin escritura | Inicialización N | —; formulación incremental, assemblies y revisión humana. |

## 6. Secuencia de recuperación restante (no cierre de B1)

**B1.3 representación**: comenzar por create_visualization, no diseñar un renderer alternativo. El factory actual lee JSON de get_variable_data o feedback.json, devuelve SVG desde VisualizationEngine (matplotlib para plantillas, inferencia/código para custom) y emite un frame visualization. session-client ignora ese frame; gateway no ofrece el tool. El requirements de visualización enumera matplotlib, numpy, pandas, scipy; native workflow instala requirements de PySD y pysimlin, así que comprobar import/version y fijar dependencias necesarias, no asumir falta de matplotlib. Primer ensayo controlado sin useAICustom: dos corridas persistentes ya existentes → get_variable_data → comparación con unidades exactas → frame SVG real → verificar IDs, malla representada, integridad, tamaño, contenido activo y persistencia/reapertura. Revisar normalización que recorta series y la conversión automática multi-run a comparison; no ocultar datos faltantes ni interpretar bandas de rejilla determinista como intervalos probabilísticos. Negativos: path fuera del scope, archivo o variable incorrectos, datos desalineados, frame fuera de sesión, SVG con contenido activo, fallo de entrega. Solo después considerar los otros tipos y CLD LLM, con presupuesto separado. No afirmar exactitud por imagen visualmente plausible.

**B1.4 documentación/archivos/evidencia**: reutilizar engine de documentación y el sandbox/RAG original. Importación autorizada de fuentes y series reales, recuperación por ID, unidad, origen y ubicación; pruebas de lectura, edición, exportación, escape de rutas y aislamiento; no escribir el modelo saltando revisiones. Después completar medios, con límites y fixtures no comerciales.

**B1.5 ampliar contratos matemáticos y motores/perfiles**: priorizar capacidades efectivamente necesarias para la reproducción publicada. Investigar Powell y formatos disponibles antes de equivalencia; soportar más dimensiones/distribuciones, edición de planes y selección histórica, validación dimensional/estructural, condiciones extremas, overrides/restauración y assemblies sin destruir evidencia. Los motores sin ejercicio deben correr con el original y su contrato; perfiles prueban su propio comportamiento, no una mera selección de catálogo.

**B1.6 recorrido integrado**: un solo proyecto y evidencia no circular: problema → hipótesis → generar → validar → simular → contrastar observaciones → explicar/visualizar → intervención explícita → resimular → documentar → guardar/reabrir. Comparar contra el recorrido publicado solo si se recuperan fuentes exactas; si no, mantener marcado bloqueado y realizar ensayo independiente con identidad y límites claros. Antes de proclamar B1 cerrado, resolver las brechas o registrar explícitamente las que quedan fuera de un alcance autorizado. No trasladar el objetivo de B1 a B2 solo por CI verde.

B2: preserva la regla Merlin original (get_feedback_information este turno antes de explicar loops; feedback solo a petición/aceptación) y separa modo autónomo explícito. Medir calidad antes/después, errores, regresiones, abstención, coste/tiempo y cobertura con controles comparables. No exigir todos los motores indiscriminadamente. B3: conservar 13 BRG existentes, registrar contraejemplos demostrables, sin nuevos invariantes por defecto.

Esta auditoría es un documento de trabajo basado en fuente y logs, no una nueva validación dinámica. No se hicieron inferencias, cambios de permisos, despliegues, ni mutaciones de motor, tests o BRG.
