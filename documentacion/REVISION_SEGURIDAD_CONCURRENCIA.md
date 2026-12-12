# Revisión de seguridad y concurrencia

**Alcance:** revisión estática del backend, frontend y configuración de Compose para preparar el despliegue interno. No se ejecutaron pruebas funcionales contra la VM ni se modificaron registros de la base de datos.

## Correcciones aplicadas al código actual

| Hallazgo | Corrección |
|---|---|
| Credenciales literales en Compose y fallbacks de MinIO/SMTP | Se trasladaron a variables de entorno requeridas u opcionales según el servicio. `.env.example` contiene solo valores de ejemplo y `.env` queda ignorado por Git. |
| Secreto fijo del endpoint interno de Socket.IO; aceptación de eventos y salas arbitrarios | Se requiere `INTERNAL_API_SECRET`, se compara en tiempo constante y el endpoint solo acepta el evento de finalización de plantillas en una sala de usuario. |
| Alta de notificaciones sin autenticación y operaciones por ID sin comprobar propietario | Las rutas requieren autenticación y las operaciones comprueban que el usuario autenticado sea el dueño de la notificación. |
| CORS reflejaba cualquier origen con credenciales en HTTP y Socket.IO | Se reemplazó por una lista explícita `CORS_ORIGINS`. |
| Descargas de archivos sin autenticación, JWT genérico en la URL y cabeceras CORS abiertas | Las descargas requieren sesión; la vista previa usa un proxy de Next.js y un token temporal asociado a la clave del archivo. Se retiraron los `Access-Control-Allow-Origin: *` y las respuestas se marcan privadas/no-cache. |
| Nombre de archivo de descarga Excel derivado directamente de la clave S3 | Se limita la longitud de la clave y se sanitiza el nombre enviado en `Content-Disposition`. |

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

Se ejecutó `pnpm audit --prod` contra el lockfile actual. El resultado reportó **110 hallazgos**: 11 críticos, 44 altos, 48 moderados y 7 bajos. No se actualizaron dependencias en esta revisión porque el árbol local de paquetes tiene directorios propiedad de `root` y la instalación no pudo terminar con el usuario de trabajo; actualizar sin poder reinstalar y compilar dejaría el cambio sin validar.

Los paquetes directos o rutas críticas más relevantes incluyen:

| Paquete/ruta | Versión detectada | Riesgo señalado por el advisory | Acción |
|---|---:|---|---|
| `next-auth` / `@auth/core` | 5.0.0-beta.31 / 0.41.2 | Hallazgos críticos y altos en autenticación; incluye escenarios de error de configuración y validación de tokens. | Migrar a versión estable corregida compatible con el proyecto y probar el flujo de sesión completo. |
| `next` | 16.2.10 | Varios advisories críticos de ejecución remota en escenarios de optimización de imágenes y `ImageResponse`. | Actualizar a una versión corregida y validar build, imágenes y rutas de metadata. |
| `handlebars` | 4.7.9 | Hallazgos críticos de inyección al compilar plantillas. | Actualizar a versión corregida y revisar que el contenido de plantillas no permita expresiones no confiables. |
| `@fastify/jwt` → `fast-jwt` | 6.3.2 | Hallazgo moderado relacionado con caché de verificación de JWT expirados sin `iat`. | Actualizar la dependencia directa/transitiva y revisar expiración/rotación de tokens. |
| `minio` → `decode-uri-component`, `stream-json`, `fast-xml-parser` | Varias versiones vulnerables | Denegación de servicio y prototype pollution en dependencias de parsing. | Actualizar MinIO SDK/dependencias transitivas y validar operaciones de objetos/XML. |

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
