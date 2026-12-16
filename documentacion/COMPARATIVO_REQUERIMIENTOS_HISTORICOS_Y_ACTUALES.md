# Comparativo de requisitos históricos, alcance actual y pruebas

**Corte:** 12 de diciembre de 2026

**Alcance:** contrastar versiones de requisitos, el catálogo funcional actual basado en código y las pruebas registradas en QA.

**Criterio:** este comparativo no borra ni reemplaza los requisitos anteriores. Conserva los IDs históricos y separa el requisito actualizado, el comportamiento real y la decisión pendiente.

## Resumen ejecutivo

Entre los libros comparados no se eliminaron IDs. El libro actualizado agregó **RF-52 a RF-56** y **RNF-26**. Cambió materialmente RF-08, RF-09, RF-12, RF-18, RF-37, RF-50, RF-51, RNF-02 y RNF-18. RF-43 conserva su texto, pero cambió su evidencia y ahora muestra una contradicción con el uso de Python en componentes auxiliares.

El requisito anterior se conserva como histórico; el actualizado describe el alcance aprobado; el código y las pruebas muestran lo que opera. Esas tres cosas no siempre coinciden.

| Libro | Requisitos funcionales | No funcionales | Comparación |
|---|---:|---:|---|
| Previo revisado contra código | 61, incluidos RF-IA-01 a RF-IA-10 | 31, incluidos RNF-IA-01 a RNF-IA-06 | Baseline histórico. |
| Actualizado | 66, conserva los requisitos de IA | 32, conserva los requisitos de IA | Agrega cinco RF y un RNF; no elimina IDs. |

El libro actualizado reemplazó la columna Estado por Aprobación de alcance. Por eso, “Aprobado para V1” significa que el alcance fue aprobado en el documento; **no demuestra implementación ni aceptación en pruebas**.

## 1. Requisitos modificados

| ID | Antes | Actualizado | Código y pruebas | Estado de conciliación |
|---|---|---|---|---|
| **RF-08** | Aprobación del cliente por enlace registra la decisión y habilita OT/recepción. | Enlace válido de un solo uso; una OT y recepción; si falla el correo posterior, conserva aprobación y documentos. | Aprobación por enlace y generación relacionada se recorrieron. La recuperación de correo se probó, pero el caso exacto debe comprobar que el reintento no duplica OT/recepción/documentos. | **Cambiado; parcialmente verificado.** |
| **RF-09** | Editar cotización y versionar mientras la OT no inicie calibración; después bloquear cambios comerciales. | Corregir documentos sin sobrescribir el original; crear versión nueva y conservar historial. | Hay bloqueos en algunos flujos; la interfaz no siempre distingue guardado exitoso de fallo al versionar. La regla interactúa con edición por unidad de RF-51. | **Cambiado; aceptación pendiente.** Aclarar sufijos alfabéticos y versión “-N”. |
| **RF-12** | Enviar PDF por Outlook institucional, con fecha y destinatario. | Registrar intentos; avisar de fallos; corregir correo y reintentar; no mostrar como enviado si falló; usar proveedor institucional configurable. | UI y Mailpit verificaron fallo, aviso para corregir en Clientes y reintento. El PDF recibido de cotización tenía mala presentación. No se validó el proveedor institucional. | **Cambiado; recuperación QA probada, PDF y correo institucional pendientes.** |
| **RF-18** | Ingresar cada instrumento por nombre, resolver una tarifa activa única y agrupar repetidos sin fusionar instrumentos físicos. | Amplía datos físicos/técnicos de cada instrumento y los datos de recepción. | Se probaron unidades, sincronización, sitios y relaciones OT/recepción. Revisión de código encontró resolución por texto/prefijo, posible magnitud n/a o precio cero, uso del sitio previo y emparejamiento por posición. | **Ampliado; posible incumplimiento.** Requiere clave estable y rechazo de coincidencia ambigua. |
| **RF-37** | Autenticación segura, bloqueo a los cinco intentos y sesión de 30 min. | Explicita Argon2id y recuperación; conserva cinco intentos y 30 min. | El backend usa Argon2; revisión registra bloqueo al tercer intento. No se probó el umbral ni la expiración en esta ronda. | **Cambiado; algoritmo alineado, umbral no alineado.** Conciliar con RNF-03. |
| **RF-50** | Mostrar “técnico calibrador asignado” e incluir nombres en recepción/acta. | Distingue asignación de ejecución real; pide reflejar cambios y trazarlos. | La UI muestra el asignado y el acta concatena nombres. No se probó un dato separado del ejecutor real. En QA faltó notificación al usuario asignado. | **Aclarado; parcial.** No llamar calibrador al asignado sin confirmar ejecución. |
| **RF-51** | Bloquear cambios comerciales e identidad del instrumento desde el inicio de calibración. | Permitir edición por unidad; proteger unidades con certificado y permitir agregar/editar unidades aún no certificadas aunque avance la OT. | El código revisado tiene bloqueos no uniformes entre cotización y endpoints directos de recepción. No se probó la matriz completa por estado y unidad. RF-55 repite esta regla. | **Cambio sustancial, aún no conciliado con la implementación.** |
| **RNF-02** | Contraseñas con bcrypt, mínimo 12 rondas. | Hash Argon2id, salt individual y parámetros documentados. | Código usa Argon2; falta auditar parámetros, almacenamiento, logs y sesiones. | **Cambiado y alineado en algoritmo; aceptación de seguridad pendiente.** |
| **RNF-18** | Integración específica con Outlook/Exchange. | Correo institucional configurable sin fijar marca, resultado por destinatario y reintentos. | Fallos y recuperación se probaron con Mailpit aislado; falta relay, remitente y autenticación institucional. | **Cambiado; QA controlado probado, integración institucional pendiente.** |

### RF-43: restricción de Python

RF-43 mantiene el mismo texto entre libros (“no usar Python”), pero cambió su evidencia: el actualizado reconoce que un parser auxiliar de plantillas usa Python y que la imagen lo instala, aunque conserva aprobación para V1. **No cumple literalmente** si la restricción abarca workers y herramientas auxiliares.

La decisión de Gestión Tecnológica debe elegir: (1) prohibición total y sustitución del parser/quita de Python del artefacto, o (2) prohibición limitada al servicio API, reescribiendo RF-43 para permitir scripts auxiliares. Hasta entonces, registrar **No conforme / decisión pendiente**, no “Completado”.

## 2. Requisitos agregados en el libro actualizado

| ID | Nuevo alcance | Estado real según evidencia | Disposición |
|---|---|---|---|
| **RF-52** | Reintentar correo posterior a aprobación por enlace sin repetir aprobación, documentos ni OT/recepción. | Recuperación de correo de cotización probada; la matriz debe enlazar el caso exacto con el conteo de registros antes/después. La revisión estática encuentra controles de idempotencia en el reintento. | **Mantener; aceptación E2E específica.** |
| **RF-53** | URL pública centralizada para API, sockets y MinIO en Docker Compose. | Configuración centralizada documentada en Compose; falta validar dominio y TLS de la VM productiva. | **Mantener; parcial.** |
| **RF-54** | Exportar reportes PDF/XLSX según filtros y manejar errores. | Factura PDF descargada y filtros dependientes verificados. No se concilió un reporte consolidado PDF/XLSX con totales conocidos. | **Mantener; parcial.** |
| **RF-55** | ID persistente por instrumento y protección de unidades certificadas. | Relaciones y flujos base probados; revisión estática halla emparejamiento por texto/posición y bloqueos desiguales en endpoints. | **Mantener; aceptación UI/API pendiente.** |
| **RF-56** | Validaciones automáticas en pull requests. | El repositorio no tiene workflows CI registrados; el plan dice que no hay runner configurado. | **Nuevo, pero no implementado.** |
| **RNF-26** | Validaciones automatizadas de integración continua. | Mismo alcance que RF-56. | **Nuevo, pero no implementado.** Mantener ambos solo si se distinguen claramente requisito funcional y atributo de calidad. |

## 3. Requisitos históricos que se conservan, pero no están en el V1 comprobado

No se borran del histórico. Se deben marcar Diferido, No implementado o Requiere decisión; retirarlos formalmente exige autoridad, fecha y motivo.

| IDs | Expectativa anterior | Evidencia actual | Tratamiento |
|---|---|---|---|
| **RF-IA-01…RF-IA-10; RNF-IA-01…RNF-IA-06** | Diez funciones de IA y controles de privacidad, costo, aislamiento y solo lectura. | El catálogo as-built indica que el widget encontrado es demostrativo, sin integración operativa de IA. | **Diferir a V2 / fuera de V1.** Conservar requisitos, no presentarlos como funcionalidad disponible. |
| **RF-26; RNF-04** | Firma digital, inmutabilidad técnica y protección verificable del certificado. | Se comprobó composición/sello PDF; no firma criptográfica validable externamente ni protección contra edición. | **No implementado en el alcance comprobado.** Distinguir sello gráfico de firma digital. |
| **RNF-17** | Aislamiento multi-laboratorio y segundo laboratorio sin cambios de código. | Esquemas y rutas revisados no muestran tenant/aislamiento consistente. | **Diferir / decisión arquitectónica.** No habilitar otro laboratorio con datos reales. |
| **RF-23** | Registro de equipos patrón usados en servicios en sitio y su retorno. | La matriz no evidencia el flujo E2E completo. | **Pendiente de confirmar vigencia.** No eliminar sin decisión del laboratorio. |
| **RF-35** | Exportar base de datos desde Reportes. | No tiene ACT equivalente con aceptación demostrada ni evidencia E2E. Tiene implicaciones de permisos y protección de datos. | **Requiere decisión funcional y de Seguridad.** Mantener como histórico hasta resolver. |
| **RF-42; RNF-09…RNF-12** | Acceso USC, rendimiento, disponibilidad y compatibilidad de plataformas. | QA local disponible; no se hizo carga institucional, medición de disponibilidad, validación completa de navegadores ni prueba productiva. | **Pendiente externo**, no retirado. |

El catálogo ACT también señala que IA, firma criptográfica/inmutabilidad PDF, multi-laboratorio y métricas de disponibilidad/rendimiento no deben asumirse implementados. Véase [Requerimientos actuales: funciones anteriores](REQUERIMIENTOS_ACTUALES_SISTEMA_METROLOGIA.md#funciones-anteriores-que-no-se-consideran-requisitos-actuales-sin-evidencia-de-código).

## 4. Requisitos frente a resultados de pruebas

| Requisito | Resultado observado | Conclusión |
|---|---|---|
| **RF-14**, asignar y notificar técnico | Asignación persistida, pero sin notificación asociada al usuario asignado: QA-ALT-RF-07. | **No cumple la notificación.** Asignación queda parcial. |
| **RF-18 / RF-51 / RF-55**, unidad e identidad | Recepción inicial, importación, sitios homogéneos/heterogéneos funcionan; revisión estática detecta emparejamiento y bloqueos riesgosos. | Flujo base cumple; protección de identidad/edición es parcial. |
| **RF-21**, PDF hasta 20 MB | Backend usa límite multipart global de 15 MiB; 15 MiB + 1 byte devolvió 413. Un PDF sintético pequeño se cargó por UI. | **No concuerda el tamaño declarado.** Fijar límite por formulario y alinear UI/API/documento. |
| **RF-22 / RF-28**, revisión y separación de funciones | Rechazo con motivo/notificación, aprobación por segundo usuario y exclusión del autocontrol probados con fixtures. | Parcial; faltan permisos API completos y certificados oficiales/acreditados. |
| **RF-24…RF-26**, sello, firma e inmutabilidad | Worker selló fixture, pero el sello se superpuso; carga institucional bloqueada por PDF base/área faltantes; firma criptográfica no demostrada. | Generación técnica parcial; no aceptar como documento USC final. |
| **RF-29 / RF-30 / RF-47 / RF-48**, pago y gate de entrega | En QA apareció IBC de salida pendiente, pero la interfaz permitió seguir en un caso. | **Inconsistencia:** el requisito dice bloquear; la UI observada dio advertencia. Aclarar envío digital versus salida física. |
| **RF-30 / paquete de certificados**, factura adjunta | En dos cotizaciones el correo de certificados incluyó comprobante y omitió el PDF de factura; la factura sí se envió por correo separado. | **Falla confirmada** frente a la instrucción vigente de incluir la factura dentro del paquete. |
| **RF-32 / RF-54**, reportes PDF/XLSX | Filtros históricos cliente → cotización → OT y descarga de factura PDF probados. Reporte consolidado y totales PDF/XLSX no conciliados. | Parcial; no marcar exportación consolidada como aprobada. |
| **RF-38 / RNF-05 / RNF-22**, bitácora | Auditoría de cambios existe, pero detalle de asignación no indica suficientemente instrumento/responsable. No se probó inmutabilidad ni cobertura total. | Parcial; auditoría integral pendiente. |
| **RF-37 / RNF-03**, bloqueo de cuenta | Revisión de código registra bloqueo al tercer intento; el requisito dice cinco. | **No concuerda el umbral.** Alinear código, mensajes y aceptación. |
| **RF-43**, Python | Parser auxiliar usa Python. | No cumple con prohibición total; requiere decisión. |

### Recorridos coherentes probados

- Inicio por recepción y vínculo posterior de cotización/OT/recepción: QA-ALT-RF-01.
- Importación OT sin cotización previa: QA-ALT-RF-02.
- Cotización homogénea con un sitio/OT y cantidad 2: QA-ALT-RF-03.
- Cotización heterogénea con tres sitios, OT hijas y recepciones: QA-ALT-RF-04 y QA-ALT-RF-05.
- Rechazo/aprobación con usuarios separados, sellado sintético y factura PDF descargable: QA-PEND-CER-01, QA-PEND-CER-02, QA-PEND-FAC-01.
- Fallo SMTP y recuperación en Mailpit para certificados/factura, más reemisión de credenciales: QA-PEND-MAIL-ENV-01 y QA-PEND-ADM-MAIL-01.
- Selectores de históricos por cliente/cotización/OT: QA-PEND-REP-01 y QA-PEND-REP-02.

El detalle está en la [matriz trazable](MATRIZ_PRUEBAS_TRAZABLE.md), sobre todo en las secciones de [revisión estática](MATRIZ_PRUEBAS_TRAZABLE.md), [flujos alternos](MATRIZ_PRUEBAS_TRAZABLE.md) y [pendientes generales](MATRIZ_PRUEBAS_TRAZABLE.md).

## 5. Requisitos ACT que conviene agregar o precisar

Son condiciones necesarias para describir lo descubierto; no sustituyen silenciosamente los RF previos.

| ACT propuesto | Requisito preciso | Motivo |
|---|---|---|
| **ACT-MAIL-01/02** (ampliar existentes) | Persistir estado e intentos reales por destinatario; distinguir encolado de envío; corregir en el módulo dueño; reintentar controladamente y verificar inbox/adjuntos. | RF-12/RF-52/RNF-18 y pruebas UI/Mailpit. |
| **ACT-FAC-01 / ACT-ENV-02** (ampliar existentes) | Generar, archivar, buscar y descargar factura; usar correo propio de factura; definir si el PDF también integra el paquete de certificados. | Factura FAC-COT-26-0010A funcionó; el paquete omitió la factura. |
| **ACT-DOC-02** (precisar existente) | Definir por formulario tipo permitido y tamaño máximo; conciliar 20 MB con 15 MiB del servidor. | QA-UPLOAD-01. |
| **ACT-NOT-02** (nuevo criterio de seguridad) | Crear/listar/marcar/eliminar solo notificaciones propias; rechazar creación anónima y acceso a IDs ajenos, incluidas rutas masivas. | IT-NOT-ACL-01 y E2E-NOT-ACL-01 fallaron. |
| **ACT-OT-MAIL-01** (nuevo) | Consolidar OT debe encolar correo de actualización o indicar por qué no se envía; guardar resultado y reintentar. | REV-OT-01. |
| **ACT-TRAZA-01** (nuevo) | Auditar actor, fecha, OT, instrumento, responsable previo/nuevo y versión al asignar/reasignar. | QA-ALT-RF-06 y QA-ALT-RF-07. |

## 6. Decisiones para cerrar el comparativo

1. Confirmar que no hay IDs eliminados en el libro actualizado y decidir formalmente cuáles requisitos históricos se difieren de V1.
2. Aprobar la regla RF-51/RF-55 por unidad y definir en qué evento comienza el bloqueo.
3. Decidir si se requiere salida física antes del correo; definir qué significa “Confirmar despacho”.
4. Aprobar el contenido del paquete de certificados y el papel del correo separado de factura.
5. Fijar el límite de carga por formulario; alinear 20 MB y 15 MiB.
6. Confirmar bloqueo a tres o cinco intentos y parámetros Argon2id con Seguridad.
7. Decidir alcance de Python y configurar proveedor/cuenta institucional.
8. Actualizar el catálogo ACT: varias filas dicen pendiente pese a que la matriz ya verificó en QA carga/revisión sintéticas, reintentos, factura descargable y filtros históricos. Actualizar a parcial sin quitar límites de formato institucional y producción.

## Fuentes

- Libro previo: [Requerimientos_Metrologia_v6_revision_codigo.xlsx](../outputs/revision_metrologia_v6/Requerimientos_Metrologia_v6_revision_codigo.xlsx).
- Libro actualizado: [Requerimientos_Metrologia_v6_actualizado.xlsx](../outputs/01a1ec9c-9d32-7b02-9562-7420ac28457d/Requerimientos_Metrologia_v6_actualizado.xlsx).
- [Catálogo ACT basado en código](REQUERIMIENTOS_ACTUALES_SISTEMA_METROLOGIA.md).
- [Matriz trazable de pruebas](MATRIZ_PRUEBAS_TRAZABLE.md).
- [Flujos por módulo: requisitos vs. código](FLUJOS_MODULOS_REQUERIMIENTOS_VS_CODIGO.md).
- [Plan de pruebas](PLAN_PRUEBAS_SISTEMA_METROLOGIA.md).

**Cierre:** el libro actualizado conserva todos los IDs anteriores, pero cambia reglas críticas y agrega seis requisitos. Si alguno sale de V1, debe quedar en este historial con estado y decisión; no se debe borrar sin trazabilidad. Los resultados QA no equivalen a aceptación institucional. Este informe es documental: no modifica código, el libro previo ni el libro actualizado.
