# Revisión de seguridad y concurrencia

**Alcance:** revisión estática del backend, frontend y configuración de Compose, complementada con pruebas funcionales en un clon QA aislado con SeaweedFS. No se probaron ni modificaron la VM institucional, la base de datos principal o el checkout principal. Los registros creados durante las pruebas están solo en la base clonada de QA.

## Correcciones aplicadas al código actual

| Hallazgo | Corrección |
|---|---|
| Credenciales literales en Compose y fallbacks de MinIO/SMTP | Se trasladaron a variables de entorno requeridas u opcionales según el servicio. `.env.example` contiene solo valores de ejemplo y `.env` queda ignorado por Git. |
| Secreto fijo del endpoint interno de Socket.IO; aceptación de eventos y salas arbitrarios | Se requiere `INTERNAL_API_SECRET`, se compara en tiempo constante y el endpoint solo acepta el evento de finalización de plantillas en una sala de usuario. |
| Alta de notificaciones sin autenticación y operaciones por ID sin comprobar propietario | Las rutas requieren autenticación y las operaciones comprueban que el usuario autenticado sea el dueño de la notificación. |
| CORS reflejaba cualquier origen con credenciales en HTTP y Socket.IO | Se reemplazó por una lista explícita `CORS_ORIGINS`. |
| Descargas de archivos sin autenticación, JWT genérico en la URL y cabeceras CORS abiertas | Las descargas requieren sesión; la vista previa usa un proxy de Next.js y un token temporal asociado a la clave del archivo. Se retiraron los `Access-Control-Allow-Origin: *` y las respuestas se marcan privadas/no-cache. |
| Nombre de archivo de descarga Excel derivado directamente de la clave S3 | Se limita la longitud de la clave y se sanitiza el nombre enviado en `Content-Disposition`. |

**Regresión API de notificaciones (15-dic-2026):** en QA se creó una notificación temporal como su usuario propietario y se probó con una segunda cuenta. Resultado: POST anónimo `401`, creación/lectura propia `200`, lectura cruzada `403`, marcado/borrado cruzados `404` y operaciones masivas cruzadas `403`. Los registros sintéticos se eliminaron. El hallazgo de autorización inicial queda corregido para los endpoints probados; falta cobertura desde UI y por todos los roles.

## Acción urgente antes de desplegar o compartir esta rama

Aunque los valores se retiraron del código actual, la revisión del historial de Git encontró credenciales literales en commits anteriores de `docker-compose.yml`, el secreto del endpoint interno y un fallback de contraseña para el usuario Director del seed. **Cambiar el archivo actual no borra esos valores de commits anteriores.** Rota las credenciales de base de datos, MinIO, correo, seed y del endpoint interno; no reutilices los valores expuestos. Antes de publicar una rama nueva a un repositorio compartido, acuerda la limpieza del historial con quienes tengan clones para evitar reintroducirlos.

No se escribieron valores reales en `.env.example`. En cada ambiente, crea `.env` fuera de Git, con valores aleatorios distintos para `AUTH_SECRET` e `INTERNAL_API_SECRET` y credenciales de mínimo privilegio. No compartas ese archivo por correo o chat.

## Riesgos que siguen pendientes

| Prioridad | Hallazgo | Evidencia y resolución pendiente |
|---|---|---|
| Alta | Las vistas previas de archivos están autenticadas, pero falta comprobar autorización por documento y módulo. | Un usuario autenticado que conozca una clave de objeto podría intentar acceder a un documento de otro módulo. Antes de producción, asociar la clave a su registro y validar el permiso de lectura correspondiente. |
| Media | El inicio de sesión bloquea la cuenta después de tres intentos fallidos. | Un tercero puede provocar la desactivación de una cuenta conocida. Añadir limitación temporal distribuida por IP/cuenta y revisar el bloqueo permanente para que no permita denegación de servicio. |
| Media | Falta cerrar una estrategia integral de concurrencia para edición. | Los `FOR UPDATE` y transacciones encontrados protegen algunas operaciones durante su escritura, pero no impiden que dos formularios permanezcan abiertos ni detectan en todos los módulos que uno guardó datos obsoletos. |
| Media | No se validó aquí la autorización de cada rol para cada archivo ni se ejecutó un análisis dinámico de seguridad. | Requiere ambiente de aceptación, matriz de permisos y datos sintéticos; no se debe inferir desde esta revisión estática. |

## Auditoría de dependencias de producción

**Revalidación del 15-dic-2026:** `pnpm audit --prod` ejecutado en la raíz del workspace respondió `No known vulnerabilities found` para el lockfile actual. Esto supersede el recuento histórico de 110 hallazgos registrado en la ejecución previa. El resultado de auditoría de dependencias no cubre vulnerabilidades de lógica, autorización, secretos expuestos en el historial de Git ni errores de configuración; esos riesgos se mantienen separados en este informe y requieren sus propias verificaciones.

### Hallazgos de auditoría previa (históricos, supersedidos por la revalidación actual)

La ejecución anterior había reportado **110 hallazgos**: 11 críticos, 44 altos, 48 moderados y 7 bajos. Las versiones siguientes describen ese snapshot anterior; no deben presentarse como resultado de la auditoría del lockfile revalidado el 15-dic-2026.

Los paquetes directos o rutas críticas más relevantes incluyen:

| Paquete/ruta | Versión detectada | Riesgo señalado por el advisory | Acción |
|---|---:|---|---|
| `next-auth` / `@auth/core` | 5.0.0-beta.31 / 0.41.2 | Hallazgos críticos y altos en autenticación; incluye escenarios de error de configuración y validación de tokens. | Migrar a versión estable corregida compatible con el proyecto y probar el flujo de sesión completo. |
| `next` | 16.2.10 | Varios advisories críticos de ejecución remota en escenarios de optimización de imágenes y `ImageResponse`. | Actualizar a una versión corregida y validar build, imágenes y rutas de metadata. |
| `handlebars` | 4.7.9 | Hallazgos críticos de inyección al compilar plantillas. | Actualizar a versión corregida y revisar que el contenido de plantillas no permita expresiones no confiables. |
| `@fastify/jwt` → `fast-jwt` | 6.3.2 | Hallazgo moderado relacionado con caché de verificación de JWT expirados sin `iat`. | Actualizar la dependencia directa/transitiva y revisar expiración/rotación de tokens. |
| `minio` → `decode-uri-component`, `stream-json`, `fast-xml-parser` (hallazgo de la rama anterior) | Dependencia retirada en la migración a AWS SDK S3 | Ese hallazgo específico ya no describe el cliente de almacenamiento activo; aún se debe auditar el árbol actual de dependencias antes de producción. | La migración reemplazó el SDK MinIO por `@aws-sdk/client-s3`; volver a escanear el lockfile de esta rama. |

El total agrupa advisories y rutas del árbol de dependencias; no equivale a 110 vulnerabilidades distintas explotables desde la aplicación. Hay que priorizar por paquete, ruta de entrada y uso real. La auditoría no ejecuta explotación ni determina por sí sola exposición. Antes de producción se debe actualizar primero autenticación, Next.js y Handlebars, regenerar el lockfile, instalar desde un árbol limpio y volver a ejecutar build y auditoría. El informe completo local de `pnpm audit` se guardó temporalmente fuera del repositorio y no contiene credenciales.

## Verificación de respuesta de la aplicación

En la repetición solicitada, `tsc -p Backend/tsconfig.json --noEmit` y `docker compose --env-file .env.example config --quiet` finalizaron correctamente. El frontend de QA en `localhost:3002` redirigió a `/Login` y esa pantalla respondió HTTP 200.

Al inicio, el gateway en `localhost:3000` respondía HTTP 500 y el backend no escuchaba. Se confirmó que el `.env` de la raíz solo tiene `PUBLIC_TUNNEL_URL`; las variables de base de datos y autenticación están divididas entre `Backend/.env` y `Frontend/.env`, y Compose no las combina. También faltaba `INTERNAL_API_SECRET` en `Backend/.env`. La instalación de pnpm había quedado incompleta porque varios directorios de `node_modules` eran propiedad de `root`.

Se añadió un `INTERNAL_API_SECRET` aleatorio solo al `Backend/.env` ignorado por Git y se reinstalaron las dependencias con `pnpm install --frozen-lockfile`. Luego el backend respondió HTTP 200 en `/health`, el gateway redirigió `/` al login, `/Login` respondió HTTP 200 y las APIs de notificaciones y vista previa de documentos respondieron HTTP 401 sin sesión, como se esperaba. `pnpm --filter backend build` y `pnpm --filter metrologia build` finalizaron correctamente. Next.js mostró una advertencia no bloqueante por un segundo `pnpm-workspace.yaml` en `Frontend/`. No se realizaron cambios en la base de datos ni se ejecutaron `prisma db push` o seed.

El servicio local que ya estaba levantado quedó respondiendo. **Una reconstrucción desde cero con el `.env` raíz sigue pendiente**: ese archivo no incluye las variables que Compose exige. Antes de reiniciar o clonar con Compose, hay que consolidar la configuración en el archivo de entorno que se usará y completar las variables requeridas; no se deben copiar los marcadores de `.env.example` como credenciales.

Durante la inspección de registros se observaron URLs de solicitudes que incluyen JWT en parámetros de consulta. Los valores no se reproducen aquí. Restringir el acceso y la retención de esos registros, evitar registrar tokens en URLs y valorar la rotación de `AUTH_SECRET` si los tokens expuestos siguen vigentes antes de poner el servicio en producción.

## Mapa de concurrencia de las rutas de escritura

| Módulo/rutas | Cobertura observada | Riesgo restante |
|---|---|---|
| Cotizaciones: crear, actualizar, estado y aprobación | Hay transacciones y bloqueos de fila en algunas transiciones; aprobación valida el estado dentro de transacción. | El `PUT` de edición no establece un bloqueo de editor durante toda la sesión ni exige una versión leída al guardar. Un formulario obsoleto puede reemplazar cambios recientes. |
| Órdenes OT: consolidar e importar | La consolidación bloquea filas relacionadas y valida invariantes del instrumento; la importación usa transacciones en varias operaciones. | No hay arrendamiento de edición ni clave de idempotencia común para reintentos de importación/consolidación. |
| Recepciones: crear, actualizar, eliminar instrumento y eliminar recepción | Se encontraron transacciones, bloqueos de fila y validaciones de pertenencia/versionado en rutas críticas. | No impide que dos usuarios editen simultáneamente; falta conflicto explícito para todos los campos y operaciones. |
| Clientes y usuarios | Hay algunas transacciones, pero las rutas CRUD no aplican una política uniforme de versión/lock. | Los últimos guardados pueden prevalecer si dos formularios actualizan el mismo registro. |
| Tarifas, sellos, plantillas y parámetros | Algunas rutas transaccionan o bloquean filas; la cobertura es desigual entre edición, estado, mapeo y versionado. | Falta un control común de edición concurrente y de datos obsoletos. |
| Certificados, facturas, envíos y reportes | Se encontraron reservas de estado o transacciones en algunos flujos de generación/envío. | Deben revisarse claves idempotentes y transiciones condicionales en cada ruta; los bloqueos actuales no equivalen a un lock visible de edición. |

## Decisión técnica recomendada para completar concurrencia

Para evitar que dos personas editen a la vez el mismo documento, hace falta un bloqueo exclusivo de edición con vencimiento y renovación periódica, aplicado tanto en las interfaces como en el backend. El backend debe rechazar escrituras sin el lock vigente; la interfaz debe mostrar quién lo tiene y permitir recuperar un lock vencido. Para operaciones de creación, importación, generación y envío, se necesitan además claves de idempotencia y transiciones condicionales.

Esta funcionalidad requiere una tabla de locks/migración y cambios coordinados en formularios y endpoints; no se considera implementada por los bloqueos de fila existentes.


## Evaluación de SeaweedFS Community para esta rama

El contenedor de prueba usa la imagen oficial `ghcr.io/chrislusf/seaweedfs:4.57`, publicada el 7 de diciembre de 2026 y marcada como la más reciente en el repositorio consultado el 14 de diciembre. La licencia del código fuente de esa etiqueta es Apache License 2.0. El proyecto publica el código fuente bajo Apache 2.0 y la atención Community figura a $0 con documentación y GitHub, sin respuesta garantizada; las capacidades y el soporte Enterprise se venden aparte. La página comercial actual exige licencia paga para producción de Enterprise; se debe confirmar que el artefacto institucional sea la edición open-source del repositorio (la imagen probada lleva metadatos Apache-2.0), no un binario Enterprise. El ritmo de releases indica mantenimiento activo, no que cada vulnerabilidad tenga parche inmediato ni que exista SLA.

La plataforma utiliza las operaciones S3 ordinarias para archivos (subir, leer, borrar, copiar/listar objetos y firmar URL con credenciales estáticas); la búsqueda de código no encontró llamadas a S3 Tables, Iceberg, Lance ni STS. El aviso GHSA-25hp-4mw7-9c75 afecta el catálogo S3 Tables/Iceberg/Lance sin autenticación bajo cierta configuración. En el ensayo aislado, esos puertos no se publicaron en el host, el endpoint S3 contestó `403` a solicitudes anónimas y, tras el ajuste descrito abajo, la identidad tiene permisos limitados a buckets explícitos. Esto mitiga exposición en esta configuración de QA, pero no corrige el defecto del producto ni basta por sí solo para certificar producción.

El aviso GHSA-p983-2j86-34vj afecta credenciales temporales STS emitidas por SeaweedFS; un token STS puede revelar credenciales temporales con más permisos que la URL prefirmada original. La aplicación firma con credenciales estáticas y no necesita STS. En esta rama se retiró `-iam.config`, la clave de firma STS y la política `s3:*`; la identidad estática de la aplicación quedó limitada a `Admin:<bucket>` para los tres buckets configurados (`documentos-metrologia`, `backups-postgres` y `backups-archivos`). La administración bucket-scoped mantiene la creación automática que requiere el backend y el worker de respaldos, y no habilita otros buckets. La prueba autenticada posterior al cambio respondió 403 a `GetFederationToken` y `AssumeRole`, sin cuerpo de credenciales.

**Evaluación técnica:** SeaweedFS Community 4.57 atendió las operaciones S3 usadas por la aplicación y los recorridos QA descritos abajo. Esto demuestra compatibilidad funcional en este clon, pero no certifica disponibilidad, recuperación ante pérdida del nodo, escalamiento ni seguridad de producción. La emisión STS quedó bloqueada en la configuración ensayada y los permisos S3 globales se redujeron a los tres buckets explícitos; el privilegio `Admin` permanece dentro de esos buckets para permitir el aprovisionamiento automático requerido. La prueba integral se reanudó con el volumen de QA montado en `/mnt/disk` dentro de Docker-in-Docker: al finalizar quedaban aproximadamente 856 GB disponibles en ese volumen. El filesystem raíz del host seguía con solo unos 2,9 GB libres; no se ejecutó una reconstrucción limpia que pudiera consumir ese espacio.

## Resultados de ejecución QA aislada (14 de diciembre de 2026)

Las pruebas se ejecutaron contra el stack de QA aislado, con la base clonada y correo dirigido al inbox controlado de prueba. Los datos, objetos y usuarios sintéticos de esta sección no pertenecen al entorno principal.

### Aprobadas

| Flujo | Resultado verificable |
|---|---|
| Almacenamiento S3 | Pasaron PUT, GET, COPY, LIST y lectura por URL prefirmada a través del gateway. Las plantillas operativas de cotización, OT y recepción se repusieron en el bucket QA desde los archivos del checkout; sus bytes y SHA-256 se verificaron contra las fuentes. |
| Cotización a recepción/OT | Se envió COT-26-0015A al inbox controlado, el enlace de aprobación produjo la OT OT-26-0011A y vinculó la recepción REC-26-0010A. La actualización y consolidación generaron nuevas versiones de OT/recepción. |
| Ruta desde recepción | La cotización COT-26-0016A creada desde una recepción se envió y aprobó mediante el enlace; se generó una OT y la recepción quedó vinculada. Después, la importación inversa vinculada generó la versión siguiente de OT y recepción, con historial V2. |
| Asignación y calibración | Tras completar estampilla e IBC de entrada, la asignación fue aceptada y el instrumento apareció en la bandeja del usuario Técnico sintético. El PDF de prueba se guardó en SeaweedFS y el certificado quedó en revisión. |
| Aprobación y sellado | La revisión aprobó el certificado; el worker completó el sellado, archivó un PDF `application/pdf` y creó una versión documental adicional. El primer intento falló porque la clave del sello no existía en el bucket QA; al restaurar los dos archivos de sello desde `Sellos/` únicamente en QA y repetir, el job completó. |
| Pago, factura y entrega | Se guardó un comprobante PDF sintético, la OT pasó a pagada y se creó FAC-COT-26-0015A. El worker generó y archivó el PDF de factura. El endpoint de descarga devolvió HTTP 200, `application/pdf` y una firma `%PDF`. |
| Correo | El inbox recibió la cotización, la aprobación, la OT, la confirmación de pago, los certificados y la factura. El mensaje de certificados llevó el certificado sellado y el comprobante; el correo de factura llevó FAC-COT-26-0015A.pdf. Los tres envíos iniciales de cotización/aprobación/OT eran tipos de mensaje distintos, no duplicados. Todos fueron al inbox de prueba configurado. |
| Reportes de factura | Consultas por número, cotización, OT y cliente, además de los cuatro filtros combinados, devolvieron la factura QA. El detalle reportó PDF disponible y la descarga entregó el PDF archivado. |
| Importación estándar OT | Con la plantilla institucional OT y el mapeo v008, el worker completó la importación sin cotización previa y creó cotización BORRADOR, OT y recepción relacionadas. |
| Importación inversa vinculada | Sin cotización seleccionada, `tipoFlujo=inverso` fue rechazado con HTTP 400 y el aviso “Selecciona la cotización para la importación inversa”. Con la cotización aprobada seleccionada, el job completó y versionó la OT/recepción existentes. Un primer archivo con datos distintos a los recibidos fue rechazado con la indicación de corregirlos desde Recepciones; al usar los datos de la unidad recibida, la importación fue aceptada. |
| Protecciones del catálogo SeaweedFS | La solicitud de prueba GHSA-25hp recibió HTTP 403 y los puertos 8181 y 9101 no fueron alcanzables desde la red de aplicación. |
| Emisión STS y permisos S3 | Tras retirar `-iam.config` y su clave, las solicitudes autenticadas `GetFederationToken` y `AssumeRole` respondieron HTTP 403 y no devolvieron credenciales. PUT, GET, LIST y DELETE pasaron en los tres buckets configurados; `CreateBucket` en un nombre no autorizado respondió HTTP 403. La API backend siguió saludable y `/health` respondió HTTP 200. |

### Fallidos

| Hallazgo | Evidencia y efecto |
|---|---|
| Notificación de asignación al Técnico | Luego de asignar la OT, el instrumento sí apareció en la bandeja del Técnico, pero el usuario no recibió ninguna fila en `notificaciones`. La inspección de `ordenes.routes.ts` tampoco encontró creación de notificación al asignar. La bandeja se actualiza, pero el aviso solicitado no se produce; falta corregirlo antes de dar por cumplido ese requerimiento. |

### Dependientes / pendientes

- No se hizo una instalación/build limpio desde cero porque el filesystem raíz del host seguía casi lleno. El stack aislado existente estuvo saludable y ejecutó los flujos, pero esa prueba no reemplaza la verificación de build reproducible.
- No se probó restaurar SeaweedFS desde una copia en nodo o infraestructura independiente, ni una pérdida/recuperación real del volumen. El segundo bucket mencionado en la configuración comparte el mismo servicio; no es una copia independiente.
- La ruta de reportes se comprobó con una factura sintética y todos los filtros, pero no con un conjunto institucional definitivo ni con datos de producción.
- La recepción sintética requirió que `tipoServicio` coincidiera exactamente con la cotización. El primer PUT de preparación fue rechazado por enviar “Calibración” cuando la línea cotizada era “NO ACREDITADO”; no guardó cambios. El reintento con el servicio que ya tenía la cotización sí pasó.
- La identidad de bootstrap conserva `Admin:<bucket>` acotado a los tres buckets para aprovisionarlos; el backend y los workers funcionales usan credenciales diferentes. Proteja la clave bootstrap como secreto de infraestructura y manténgala fuera de las credenciales de aplicación.

**Estado de la evidencia y traslado:** las comprobaciones STS y S3 se ejecutaron en QA aislado sobre SeaweedFS 4.57. La rama `codex/deploy-usc-vps` ahora incorpora esa configuración y el código de almacenamiento compatible, junto con aprovisionamiento de los tres buckets durante el bootstrap. El despliegue en la VM institucional y la migración de objetos MinIO existentes aún no se ejecutaron.

Referencias: [GHSA-25hp-4mw7-9c75](https://github.com/seaweedfs/seaweedfs/security/advisories/GHSA-25hp-4mw7-9c75), [GHSA-p983-2j86-34vj](https://github.com/seaweedfs/seaweedfs/security/advisories/GHSA-p983-2j86-34vj), [release 4.57](https://github.com/seaweedfs/seaweedfs/releases/tag/4.57), [licencia Apache 2.0](https://github.com/seaweedfs/seaweedfs/blob/4.57/LICENSE), [soporte Community](https://www.seaweedfs.com/docs/support/).

## Revisión local y vista previa QA (14-dic-2026)

La repetición de la interfaz local usó SeaweedFS Community 4.57 y un alias Gmail de QA. El certificado sintético se cargó, aprobó, se recuperó y se renderizó en la vista previa; el comprobante creó la factura `FAC-COT-26-0019A`; el correo de certificados y el correo separado de factura llegaron al inbox con sus PDF; Reportes permitió descargar la factura. Los estados registrados por la aplicación fueron `ENVIADO`, con un intento por mensaje y sin error. Evidencia visual agregada a `documentacion/evidencias-pruebas/e2e-seaweedfs-20261214/` y filas nuevas en `MATRIZ_PRUEBAS_TRAZABLE.md`.

El archivo no se reprodujo como fallo de visor en una sesión autenticada vigente. La primera pestaña local estaba en `/Login` porque su sesión había caducado; tras iniciar sesión, el PDF apareció. Falta hacer más claro el aviso de sesión vencida al abrir un archivo protegido.

La configuración de servidor `docker-compose.server.yml` y el script de despliegue pasan validación sintáctica/Compose después de ejecutar `./deploy-server.sh validate`. Aún no se levantó el Compose de servidor ni se hizo su build limpio: el root filesystem es `/dev/sda2` de 218 GB con aproximadamente 2,3 GB libres; el disco ext4 adjunto de 931,5 GB (`/dev/sdb`) está sin montar. El Docker-in-Docker QA guarda sus datos en una ruta bajo `/media/casa-sanchez/1T DISK`, que hoy sigue en `/`; montar el disco encima de esa ruta ocultaría el DockerRootDir activo. No se intentó montar ni construir para evitar detener o llenar el stack QA. Se necesita montar el disco en una ruta separada y configurar allí el data-root antes del build aislado.

El despliegue interno usa HTTP por el puerto 80 y `metrologia.usc.edu.co`; TLS y exposición pública no se probaron ni se habilitaron. La cuenta Gmail de despliegue permanece en `.env.smtp` privado y debe copiarse por canal seguro a la VM; sus secretos no están en el repositorio.

## Revalidación de cierre local · 16-dic-2026

Las observaciones anteriores describen revisiones históricas. La autorización por documento y módulo y los permisos de auditoría se corrigieron y probaron en la rama actual. Se comprobó la escritura concurrente de OT mediante control de versión, con una actualización aceptada y otra rechazada con 409. La cobertura de concurrencia es la de los casos ejecutados y no acredita todos los formularios.

La auditoría de dependencias detectó un aviso moderado nuevo en `semver`. Se aplicó una resolución a 7.8.6 y `pnpm audit --prod` terminó sin avisos conocidos. El escaneo del historial también localizó un valor de prueba en un commit anterior. La rotación de credenciales que hayan sido reales depende de sus propietarios y del inventario institucional. La ausencia de avisos conocidos no equivale a una auditoría de seguridad de la VM.

El despliegue aislado, la recuperación de datos, TLS de prueba y los límites de la validación se documentan en [Matriz de pruebas](MATRIZ_PRUEBAS_TRAZABLE.md#cierre-de-correcciones-y-verificaciones-locales--16-dic-2026). Falta la aceptación institucional.

### Secretos históricos y arranque seguro · 16-dic-2026

El [escaneo de valores locales conocidos](evidencias-pruebas/cierre-20261216/secret-scan-final.log) identificó coincidencias históricas de credenciales de PostgreSQL y MinIO en cinco rutas. Se redactaron los valores del informe actual. La contraseña antigua fue rechazada por el PostgreSQL local activo mediante una conexión desde otra instancia; la configuración privada vigente sí autenticó. Tampoco hubo coincidencias exactas entre las variables sensibles de los contenedores locales activos y los blobs históricos revisados. Esto no establece si las credenciales siguen activas en otras instalaciones. Los valores anteriores permanecen en el historial de Git. Sus propietarios deben revisar y rotar cualquier credencial aún válida, incluidas las de servicios externos, y coordinar la limpieza del historial y las copias. No se imprimieron valores en la evidencia.

El arranque del servidor ahora inicializa solo bases vacías. Para bases existentes compara el esquema antes de continuar y no vuelve a ejecutar la semilla, que podría modificar permisos. La [prueba aislada](evidencias-pruebas/cierre-20261216/bootstrap-database.log) confirmó la conservación de permisos y el rechazo de un esquema divergente. La comparación de Prisma no verifica todos los objetos SQL personalizados, como triggers e índices parciales. Revise esos objetos y el respaldo antes de una migración.

### Aislamiento de notificaciones verificado · 16-dic-2026

La [prueba HTTP y Socket.IO](evidencias-pruebas/cierre-20261216/notificaciones-seguridad.log) utilizó dos cuentas ficticias y disparadores PostgreSQL reales. Una cuenta no pudo consultar, crear, marcar ni borrar notificaciones de la otra. El intento de unirse a otra sala fue ignorado. Las sesiones ausentes o invalidadas fueron rechazadas. La prueba se limita al entorno local aislado.
