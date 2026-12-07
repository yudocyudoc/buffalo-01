# Principio de integridad de operaciones

**El LLM propone modificaciones; el software garantiza la integridad de las operaciones.**

No se delega al modelo de lenguaje el cumplimiento de invariantes que el código puede garantizar. Es la misma filosofía de Change Guard, aplicada a Buffalo.

| Responsabilidad del agente (Merlin y los demás) | Responsabilidad del software |
|---|---|
| Interpretar la intención | Validar el contrato de cada operación |
| Proponer ecuaciones | Comprobar referencias |
| Formular hipótesis | Preservar invariantes |
| Decidir cambios estructurales | Aplicar cambios atómicos |
| Interpretar consecuencias | Calcular consecuencias |
| Determinar si cumplió el objetivo | Detectar operaciones redundantes |
| Justificar una revisión | Registrar exactamente qué cambió |

## Origen

En el experimento de errores sembrados (corrida 1, run 47726612765), 10 de las 16 sesiones sembradas agotaron el tope de 12 llamadas. En 4 se perdieron relaciones causales: en un caso de harvest quedó 1 de 6. El diagnóstico offline con las herramientas originales encontró tres causas:

- `add` duplicaba una relación existente.
- `remove` borraba todas las copias, incluida la original.
- Un renombre dejaba relaciones colgantes.

Además, toda edición respondía «Successfully edited… validated», aunque no hubiera cambiado nada o hubiera aceptado una relación hacia una variable inexistente. El agente no tenía forma de saber qué había hecho su edición.

## Aplicación actual: herramientas de edición del modelo

Archivos: `agent/tools/builtin/largeModelTools.js` y `modelEditIntegrity.js`.

- **Contrato**
  - Una relación nueva solo se acepta si sus dos extremos son variables del modelo; el lote completo se rechaza antes de aplicar nada.
  - Añadir una relación existente la actualiza; nunca la duplica.
  - Un renombre se propaga a las ecuaciones y a las relaciones.
- **Redundancia**
  - Cada estado se identifica con un hash canónico, que no depende del orden de variables, relaciones ni claves.
  - Una edición que no cambia el hash no se envía ni crea una revisión, y se responde «sin cambios, no la repitas».
  - Una edición que devuelve el modelo a un estado anterior se aplica, porque puede ser una reversión deliberada, pero se advierte que deshace las ediciones posteriores. Así se hacen visibles los ciclos.
- **Consecuencias**: cada confirmación dice exactamente qué cambió:
  - variables añadidas, quitadas y cambiadas, con sus campos;
  - relaciones añadidas, quitadas y cambiadas, contando copias;
  - specs y módulos;
  - además, notas sobre lo que se hizo en lugar de lo pedido.
- **Relaciones frente a ecuaciones** (solo en diagramas de stocks y flujos; por ahora solo se informa):
  - **missing**: una ecuación usa una variable sin que exista una relación desde ella. Son relaciones derivadas, con semántica establecida.
  - **unsupported**: ninguna ecuación ni flujo del stock respalda la relación. Puede estar desactualizada o ser información causal que el modelador declaró a propósito, así que se conserva siempre.
  - **dangling**: un extremo no existe.
  - **duplicates**: la misma relación está guardada más de una vez.
  - No se exigen relaciones entre un flujo y su stock, porque los modelos difieren en si las dibujan.
  - La polaridad no se calcula todavía. Cuando se calcule, solo se hará donde se pueda determinar; en el resto quedará «no verificada», sin inventarla.

## Análisis entregado por el cliente

Un cliente puede adjuntar al modelo que devuelve, tanto en `get_current_model` como en la respuesta a cada guardado, un campo opcional `structureAnalysis` con lo que calculó de forma determinista sobre ese mismo modelo. El agente lo muestra junto a `errors` y `unitWarnings`, y no lo guarda como parte del modelo. Así el agente recibe la información sin tener que decidir pedirla. Por ahora solo lo usa el piloto v2 del experimento sembrado.

## Pendiente

- **Sincronización determinista de relaciones derivadas de ecuaciones.** Antes de activarla, hay que medir en el piloto si el informe basta para cortar los bucles.
- **Condición de término en el flujo de modificación de Merlin** (`merlin.md`): no repetir una edición sin efecto y no editar si el modelo ya cumple. Requiere actualizar `CONFIG_HASH`.
- **Extender el principio a los demás agentes y operadores de Buffalo**: Socrates, Athena, los operadores privados y los clientes de laboratorio.
