# Estado de la aplicación: fallos, diferencias y pendientes

**Corte de evidencia:** 11 de diciembre de 2026
**Ambientes revisados:** código local y QA local; los recorridos interactivos usaron datos y archivos ficticios.
**Propósito:** resumir qué funciona, qué falla, qué no concuerda con los requisitos o entre documentos, y qué queda pendiente, bloqueado o sin verificar.

## Resumen ejecutivo

La plataforma permite completar varios recorridos de negocio en QA: cotización aprobada → OT/recepción → asignación → revisión de certificado → sellado sintético → factura PDF y correos controlados; también se probó iniciar desde una recepción y desde una importación OT, y se verificaron los tres sitios de calibración. La recuperación de correo funcionó para cotización, usuarios y los envíos separados de certificado/factura cuando Mailpit estaba conectado.

**La aplicación todavía no debe considerarse lista para producción.** Hay un hallazgo crítico de autorización en notificaciones, problemas en el paquete de entrega y ausencia de notificación de asignación, riesgos de recuperación documental, bloqueo de certificados por sellos incompletos y credenciales/secreto que deben retirarse y rotarse. Además, faltan validaciones institucionales de formatos, seguridad, despliegue, restauración y rendimiento.

En este reporte:

- **Falló / no cumple:** se intentó un caso y el resultado observado contradice el criterio esperado.
- **Pendiente:** no hay evidencia suficiente de que el caso se haya probado o aceptado.
- **Bloqueado / suspendido:** el entorno o los insumos necesarios no permiten ejecutar la validación.
- **Parcial / cumple con límite:** el recorrido funcionó en QA, pero solo con datos sintéticos o sin validar el formato/condición institucional.
- **No confirmado:** hay una señal ambigua o una diferencia que requiere una regla funcional aprobada antes de clasificarla como defecto.

## 1. Hallazgos confirmados que fallan o no concuerdan

| Prioridad | Módulo / referencia | Qué ocurre exactamente | Efecto para el usuario / estado |
|---|---|---|---|
| **Crítica** | Notificaciones · `ACT-NOT-01`, `QA-NOT-ACL-01` en [requerimientos actuales](REQUERIMIENTOS_ACTUALES_SISTEMA_METROLOGIA.md#inventario-funcional-trazable) | La ruta de creación acepta una solicitud sin autenticación; las rutas de consulta, lectura, marcado y eliminación aceptan IDs de otra cuenta sin verificar propiedad o permiso específico. QA reprodujo creación anónima y acceso entre usuarios. | Un usuario puede actuar sobre notificaciones de otra cuenta. Corregir y repetir pruebas de autorización por usuario/rol antes de producción. |
| **Alta** | Entrega y Envío · `E2E-FLOW-08`, `QA-PEND-MAIL-ENV-02` en [matriz](MATRIZ_PRUEBAS_TRAZABLE.md#flujo-e2e-integral-cotización--recepción--ot--certificado--entrega-11-dic-2026) | El correo de certificados adjunta el comprobante de pago bajo un nombre de PDF de cotización, pero no incluye la factura. Se comprobó en dos cotizaciones QA (`COT-26-0009A` y `COT-26-0010A`). La factura sí llega por separado al correo de factura. | **No cumple el requisito expresado:** la factura también debe incluirse dentro del paquete enviado con los certificados. |
| **Alta** | Órdenes de Trabajo · `QA-ALT-RF-07` en [matriz](MATRIZ_PRUEBAS_TRAZABLE.md#flujos-alternos-recepción-inicial-importación-ot-sitios-homogéneos-y-heterogéneos-11-dic-2026) | Al asignar una OT a un usuario, la relación quedó persistida y la OT versionó, pero el usuario asignado no recibió una notificación asociada a la asignación. | El responsable puede no enterarse del trabajo asignado. La asignación funciona en datos; la notificación requerida falló. |
| **Alta** | Órdenes de Trabajo / correo · `REV-OT-01` en [matriz](MATRIZ_PRUEBAS_TRAZABLE.md#revisión-estática-transversal-de-generación-envíos-y-recuperación-10-dic-2026) | Consolidar directamente una OT genera/versiona el documento, pero la ruta crea el job sin la acción que el servicio de correo necesita. No se agenda un mensaje de actualización ni queda un fallo de envío que se pueda reintentar. | La actualización de OT puede completarse sin avisar por correo y sin una vía de recuperación visible. Es distinto del envío que se activa desde otros recorridos de cotización. |
| **Alta** | Auditoría · `QA-ALT-RF-06` en [matriz](MATRIZ_PRUEBAS_TRAZABLE.md#flujos-alternos-recepción-inicial-importación-ot-sitios-homogéneos-y-heterogéneos-11-dic-2026) | La auditoría registra el cambio de estado/código de OT, pero el detalle probado no identifica explícitamente el instrumento ni el usuario que se asignó. | La bitácora no permite reconstruir con precisión quién asignó qué instrumento a quién. |
| **Alta** | Certificados · `REV-CER-01` y `REV-CER-02` en [matriz](MATRIZ_PRUEBAS_TRAZABLE.md#revisión-estática-transversal-de-generación-envíos-y-recuperación-10-dic-2026) | El código deja un sellado fallido en estado terminal sin una ruta localizada para volver a encolarlo. Además, la carga desde Calibración bloquea si cualquiera de los sellos configurados carece de PDF base o área documental. La configuración QA tenía esos campos incompletos. | Una falla posterior a la aprobación puede dejar el certificado aprobado sin PDF recuperable desde la UI/API. Mientras falten mapeos, QA no puede validar la emisión institucional completa. El sellado sintético sí funcionó en un recorrido separado, pero no resuelve estos dos riesgos. |
| **Alta** | Recepción / sincronización con OT y cotización · [revisión especial](FLUJOS_MODULOS_REQUERIMIENTOS_VS_CODIGO.md#revisión-especial-altas-cambios-y-bajas-de-instrumentos-en-recepción) | La revisión de código identifica sincronización por nombre/prefijo, posible tarifa/precio `0` o magnitud `n/a` si no resuelve, cambio de sitio usando el valor anterior, emparejamiento ambiguo por nombre/posición y endpoints de edición/baja que no aplican el mismo bloqueo que cotización cuando la OT está avanzada. | Hay riesgo de desalinear tarifa, sitio, instrumento físico, OT y certificado histórico. La restricción visual por sí sola no protege las rutas API. Requiere pruebas de regresión y validar/corregir controles backend antes de permitir edición avanzada. |
| **Alta** | Seguridad / despliegue · `ACT-DEP-01` y [riesgos del plan](PLAN_PRUEBAS_SISTEMA_METROLOGIA.md#riesgos-y-pruebas-que-siguen-abiertas) | La documentación registra credenciales de configuración versionadas y un secreto fijo para una ruta/socket interno. El rechazo de una credencial incorrecta se probó; el secreto válido no se usó ni se expuso. | Retirar secretos del repositorio/configuración, rotarlos y validar con Seguridad. No conectar producción con secretos comprometidos o compartidos en archivos versionados. |
| **Media** | Importación OT · `QA-ALT-RNF-01` en [matriz](MATRIZ_PRUEBAS_TRAZABLE.md#flujos-alternos-recepción-inicial-importación-ot-sitios-homogéneos-y-heterogéneos-11-dic-2026) | Un XLSX reconstruido con OpenPyXL falló con `Cannot read properties of undefined (reading 'anchors')`. La UI mostró el error técnico y no explicó cómo recuperar el archivo. La importación se completó al regenerar el fixture con ExcelJS preservando el libro. | La importación depende de conservar estructuras internas del libro y la recuperación no está explicada al usuario. La plantilla modificada mediante ExcelJS sí pasó; no se debe generalizar el fallo a todos los XLSX. |
| **Media** | Certificado PDF · `QA-PEND-CER-02` en [matriz](MATRIZ_PRUEBAS_TRAZABLE.md#pendientes-generales-revisión-sellado-despacho-y-filtros-históricos-11-dic-2026) | El worker produjo un PDF sellado para el fixture sintético, pero el sello/marca QA ocupa demasiado espacio y se superpone con contenido. Una vista previa revisada previamente convirtió el tamaño de imagen en puntos, produciendo una página de `2550 × 3300 pt` en vez de carta. | La generación técnica no garantiza legibilidad ni tamaño imprimible. Falta ajustar y verificar con el fondo oficial; no aceptar ese fixture como formato USC. |
| **Media** | Despacho / salida física · `E2E-FLOW-09`, `QA-PEND-ENV-02` en [matriz](MATRIZ_PRUEBAS_TRAZABLE.md#pendientes-generales-revisión-sellado-despacho-y-filtros-históricos-11-dic-2026) | Después de enviar, “Confirmar despacho” siguió visible y no se observó una confirmación inequívoca de entrega física. Además, QA permitió enviar mientras mostraba IBC de salida pendiente. | La UI no deja claro si el envío digital terminó, si se confirmó el despacho o si el instrumento fue entregado. Esto requiere definir estados y política con el área. No se probó una entrega física real. |
| **Media, riesgo estático** | Reportes y archivos · `REV-REP-01`, `REV-PLT-01`, `REV-SEL-01` en [matriz](MATRIZ_PRUEBAS_TRAZABLE.md#revisión-estática-transversal-de-generación-envíos-y-recuperación-10-dic-2026) | Si una de dos cargas concurrentes PDF/Excel falla, el archivo que sí se subió puede quedar huérfano. Una falla al registrar versión XLSX puede dejar objeto sin referencia en MinIO; un PDF temporal de sellado no se limpia en todos los caminos terminales. | Posibles objetos huérfanos que consumen almacenamiento y complican auditoría. Hallazgos de revisión de código; no se provocaron en producción ni se midió su frecuencia. |

## 2. Diferencias entre lo requerido, el código y lo probado

| Tema | Diferencia encontrada | Qué debe aclararse o actualizarse |
|---|---|---|
| Envío digital vs. entrega física | La revisión de flujo describe que el backend bloquea el correo hasta completar la salida física; la recomendación funcional propone permitir el envío digital cuando los certificados y pago estén listos, dejando retiro físico como estado posterior. En QA se observó la advertencia de salida incompleta y aun así se permitió continuar en algunos recorridos. | El área debe decidir la regla única. Separar “pago registrado/validado”, “correo enviado” y “retiro físico” si ese es el proceso aprobado. Referencia: [flujo entrega](FLUJOS_MODULOS_REQUERIMIENTOS_VS_CODIGO.md#8-entrega-y-envío-rf-29-a-rf-31-rf-47-y-rf-48). |
| Qué significa asignar | El flujo de negocio espera notificar al técnico; en los datos de QA la asignación sí se guardó, pero no generó notificación. | Mantener asignación persistida como funcionalidad parcial y registrar la notificación como fallo, no marcar todo el caso como “cumple”. |
| Código del certificado vs. aprobación | La FSM y las observaciones de código indican transiciones que no son idénticas a la expectativa de que toda carga completa inicie revisión. | Acordar qué estado significa “pendiente de revisión” y cuándo cambia la OT; agregar caso de aceptación por cada certificado de una OT. Referencia: [flujo OT](FLUJOS_MODULOS_REQUERIMIENTOS_VS_CODIGO.md#3-órdenes-de-trabajo-rf-13-a-rf-17-rf-ia-04-y-rf-ia-07). |
| Recepción y cotización | Recepción puede crear inicialmente una línea con magnitud `n/a` y precio cero; la sincronización posterior intenta resolver tarifa usando texto. Eso no equivale a una resolución comercial exacta por tarifa/sitio/servicio. | Definir una clave de tarifa y cardinalidad de instrumento físico vs. unidad comercial; no asumir que agrupar por nombre garantiza una cotización correcta. Referencia: [altas/cambios de instrumentos](FLUJOS_MODULOS_REQUERIMIENTOS_VS_CODIGO.md#revisión-especial-altas-cambios-y-bajas-de-instrumentos-en-recepción). |
| Versiones de recepción | En QA el código cambió `REC-...B → C → D`, pero el campo numérico `VERSION` se observó en 2. | No hay regla documentada suficiente para afirmar que sea un bug. Definir si letra y campo numérico representan versiones distintas y luego probar la regla. Caso `QA-PEND-TRAZ-01`. |
| Estado de los informes | El [catálogo ACT](REQUERIMIENTOS_ACTUALES_SISTEMA_METROLOGIA.md#inventario-funcional-trazable) y el [plan](PLAN_PRUEBAS_SISTEMA_METROLOGIA.md#casos-de-prueba-por-módulo) contienen filas “pendiente” o “bloqueado” redactadas antes de algunas pruebas UI del 11-dic. | El catálogo dice que la revisión/carga/sellado, generación/descarga de factura, recepción IMAP de certificados/factura y filtros históricos siguen pendientes; la matriz del 11-dic sí verificó rechazo/aprobación con fixtures, PDF de factura descargable, reintentos vía Mailpit y dependencia de filtros. Actualizar esos estados como **parciales** y conservar los límites institucionales. No borrar los pendientes que aún no se probaron (acreditación, formatos USC y producción). |

## 3. Qué sí quedó comprobado en QA

- **Rutas de negocio:** recorrido normal, inicio desde recepción, importación OT sin cotización previa, cotización homogénea y heterogénea con sitios `LABORATORIO`, `CLIENTE` e `INTERNO_USC`. Ver `QA-ALT-RF-01` a `QA-ALT-RF-05` en la [matriz](MATRIZ_PRUEBAS_TRAZABLE.md#flujos-alternos-recepción-inicial-importación-ot-sitios-homogéneos-y-heterogéneos-11-dic-2026).
- **Certificados sintéticos:** carga, rechazo con motivo, notificación al cargador, aprobación por otra identidad, trabajo del worker y consulta del PDF sellado. No se simuló calibración metrológica real ni se certificó plantilla institucional.
- **Correos:** el error SMTP se mostró tras tres intentos; al conectar Mailpit, los registros de certificado y factura existentes se recuperaron en el intento 4. Administración también pudo restablecer usuarios mediante una nueva emisión. Se usaron `.invalid`; no salió correo externo.
- **Factura y búsqueda:** se generó y descargó `FAC-COT-26-0010A.pdf`. Cliente → cotización → OT redujo correctamente las opciones en Facturas archivadas y Búsqueda de certificados históricos.
- **Tarifas/importación y documentos:** la matriz conserva ejecuciones previas de carga/importación y generación QA. El éxito con una plantilla modificada no demuestra aprobación de formato USC ni cumplimiento contable.

La evidencia está indexada por ID en [MATRIZ_PRUEBAS_TRAZABLE.md](MATRIZ_PRUEBAS_TRAZABLE.md), incluidos los archivos de [esta ronda](evidencias-pruebas/e2e-completar-pendientes-20261211/).

## 4. Pendiente, suspendido o sin validar

### Pendientes de corrección antes de producción

1. Cerrar el acceso entre cuentas en notificaciones y proteger el alta anónima.
2. Corregir el adjunto del paquete de certificados y volver a verificar contenido y hash en inbox aislado.
3. Crear y comprobar la notificación al usuario asignado; completar el detalle de auditoría del instrumento/responsable.
4. Agregar recuperación para PDF de factura/sellado en estado terminal y limpiar objetos temporales/huérfanos cuando falla una etapa.
5. Alinear la generación de correo de actualización OT y definir estados inequívocos de envío y despacho físico.
6. Revisar sincronización y bloqueos backend de recepción/cotización/OT para no cambiar instrumentos vinculados a certificados ni reutilizar tarifas por coincidencia ambigua.
7. Rotar credenciales/secreto expuestos y guardarlos fuera del código/configuración versionada.

### Bloqueados por insumos o decisiones

- **Formatos institucionales:** cargar los PDF base y áreas de sello aprobadas; mapear/validar R-CM003, R-CM005, R-CM010 y certificado acreditado/no acreditado contra las versiones vigentes de USC.
- **Política funcional:** decidir si el correo se puede enviar antes de registrar la entrega física y qué significa “Confirmar despacho”. Aclarar factura dentro del paquete o como correo separado, además del valor fiscal/contable del PDF.
- **Infraestructura institucional:** VM, DNS, TLS, remitente institucional, permisos de Microsoft 365/SMTP o Graph, reglas de seguridad, monitoreo, backup y prueba de restauración.

### No se probó todavía de forma suficiente

- Permisos por rol en todos los endpoints y pantallas; autorización de descarga de documentos propios/ajenos; auditoría sin secretos.
- Errores de carga: MIME falso, archivo dañado, tamaño máximo y sobrelímite para cada formulario.
- Sellado y emisión con plantilla institucional acreditada, resultado metrológico válido, layout/impresión final y múltiples instrumentos.
- Generación consolidada PDF/Excel con datos conocidos y comparación de totales; recuperación de fallo parcial de MinIO.
- Concurrencia de dos usuarios al asignar, versionar, aprobar o enviar; transacciones con fallo intermedio.
- Rendimiento con volumen/concurrencia esperados, desconexión/reconexión de pestaña, restore de base y objetos desde backup.
- Validación final en build de producción sobre VM institucional y acceso TLS. Los resultados de QA local no equivalen a aceptación productiva.

## 5. Estado global y margen de aceptación

| Área | Estado a este corte | Lectura práctica |
|---|---|---|
| Recorridos QA comunes y alternos | **Parcialmente conformes** | Hay flujos completos con registros ficticios, pero permanecen defectos funcionales arriba. |
| Correos de cotización/usuarios/certificado/factura | **Recuperación demostrada con límites** | Mailpit confirma recepción local; paquete de certificados incorrecto. No valida servicio institucional. |
| Certificados y documentos | **Parcial / no aceptables como formatos USC** | Worker y archivo funcionan con fixtures; falta sello/base/mapeo oficial y validación visual/acreditada. |
| Seguridad | **No conforme** | Hallazgo de autorización de notificaciones y secretos por retirar/rotar bloquean una aprobación de producción. |
| Producción institucional | **Pendiente / suspendida** | Faltan infraestructura, configuración de correo, TLS, pruebas de carga y recuperación. |

**Conclusión:** QA confirmó que varias rutas ejecutan, no que el sistema entero esté correcto. Los fallos reproducidos están nombrados en la tabla 1; las diferencias entre intención y comportamiento en la tabla 2; lo pendiente o suspendido en la sección 4. La matriz es el registro detallado de evidencia, y este archivo es su resumen ejecutivo. No se hicieron cambios de código ni envíos externos para elaborar este informe.
