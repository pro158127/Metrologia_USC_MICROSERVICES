# Guía de preparación para despliegue institucional

**Revisión:** 16 de diciembre de 2026  
**Estado:** guía de implementación basada en el repositorio; el despliegue institucional todavía no está ejecutado ni validado.

## Compose local y Compose del servidor

El repositorio mantiene dos archivos porque cubren ambientes diferentes:

- `docker-compose.yml`: desarrollo local. Publica el portal solo en `127.0.0.1:3000` y PostgreSQL/Redis solo en loopback. Backend y workers leen las credenciales SMTP desde `.env.smtp`.
- `docker-compose.server.yml`: despliegue interno en la VM. Publica Nginx en el puerto 80, usa volúmenes persistentes para PostgreSQL, Redis y SeaweedFS, y agrega `bootstrap` para instalar dependencias, aprovisionar buckets y preparar la base.

Para levantar el ambiente local con las credenciales de QA del archivo ignorado `.env.server` y el Gmail real de `.env.smtp`, desde la raíz del repositorio:

```bash
AUTH_URL=http://localhost:3000 \
FRONTEND_URL=http://localhost:3000 \
CORS_ORIGINS=http://localhost:3000 \
PUBLIC_TUNNEL_URL=http://localhost:3000 \
OBJECT_STORAGE_PUBLIC_ENDPOINT=http://localhost:3000 \
docker compose --env-file .env.server -f docker-compose.yml -p metrologia-local up -d --build
```

`.env.server` aporta secretos de aplicación, base de datos y SeaweedFS; `.env.smtp` aporta SMTP. Ambos archivos están ignorados por Git y no deben copiarse al repositorio. Para detener el ambiente local sin borrar datos, ejecute el mismo comando Compose con `down`, sin `-v`. El backend de desarrollo usa la misma comprobación segura de esquema que el servidor y no vuelve a ejecutar la semilla sobre una base existente.

El script `./deploy-server.sh validate` valida la composición del servidor sin levantar servicios; `./deploy-server.sh start` prepara y levanta el ambiente interno. El acceso por defecto es HTTP interno. Consulte las condiciones de publicación y la configuración opcional de TLS de esta guía.

## Alcance y condiciones de publicación

El Compose del servidor ejecuta el build de Next.js y lo inicia en modo producción. El backend y los workers se ejecutan con Node. El workspace se monta en la VM, con destinos de escritura específicos para las dependencias y los artefactos de Next.js. El arranque prepara una base vacía con el esquema y la semilla. Si la base ya existe, compara el esquema y comprueba la inicialización sin volver a ejecutar la semilla. Si detecta diferencias, se detiene. Haga un respaldo y revise una migración explícita antes de continuar. Evite `--accept-data-loss`.

La prueba local aislada cubre el arranque de esta composición, compilación y navegación. La aceptación de la VM, la revisión institucional de seguridad y la aprobación de documentos y correo siguen pendientes. El acceso inicial es HTTP interno. HTTPS se habilita con el complemento TLS descrito al final.

El plan de aprovisionamiento propone 8 vCPU, 16 GB RAM y 300 GB SSD para la VM, sujeto a validar con pruebas de carga y datos reales del piloto. Los 300 GB son una propuesta de disco total. Incluya el sistema operativo, motor Docker, capas e imágenes, logs, temporales, caché de compilación, PostgreSQL, SeaweedFS y respaldos que residan en la VM. Evite contar dos veces los servicios externos.

## Recursos y decisiones que debe entregar Gestión Tecnológica

| Recurso | Definición requerida |
|---|---|
| DNS y URL | Nombre final aprobado por el Director de Metrología y Gestión Tecnológica; registro DNS apuntando al proxy/balanceador asignado. |
| TLS | Certificado institucional válido, cadena de confianza, responsable de renovación y terminación TLS en proxy aprobado. |
| VM y acceso | Linux LTS aprobado, cuenta nominal de despliegue, SSH solo por VPN/bastión o IP fija autorizada, y canal para transferencia de artefactos. No habilitar SSH directo como root. |
| PostgreSQL | PostgreSQL 16 con pgvector o servicio compatible, base y usuario de servicio de mínimo privilegio, TLS interno si la política lo requiere, cuotas, backups y restauración. |
| Redis | Redis para BullMQ, accesible solo desde la red de servicios. Definir persistencia y política de reinicio de cola. |
| Almacenamiento de documentos | SeaweedFS Community 4.57 en esta rama, con endpoint S3 privado y tres buckets persistentes. Gestión Tecnológica debe aprobar capacidad, cuotas, respaldo independiente y condiciones de soporte antes de producción. |
| Correo | Director y administrador Microsoft 365/Google deben definir remitente y método aprobado. Para Gmail de prueba se requieren IMAP TLS (host/puerto), buzón de aceptación y contraseña de aplicación/OAuth permitida. No solicitar ni guardar credenciales en este documento. |
| Secretos | Vault/gestor institucional o archivo de secretos de despliegue con permisos restringidos para AUTH_SECRET, conexiones de BD/Redis/SeaweedFS y credenciales de correo. No almacenar valores en Git, imagen Docker, Compose versionado ni logs. |
| Red | Entrada de usuarios solo por HTTPS 443; HTTP 80 solo redirección si la USC lo permite. SSH por red administrativa. PostgreSQL, Redis, API y SeaweedFS S3 (8333) no se exponen directamente a Internet. Definir egreso a correo y registro de imágenes. |
| Observabilidad | Logs sin secretos, métricas de CPU/RAM/disco, volumen SeaweedFS, salud de DB/Redis, tamaño/edad de colas, fallos de correo, alertas y responsables. |

## Variables de configuración que deben quedar definidas

Los nombres corresponden a la configuración encontrada en el repositorio. Gestión Tecnológica debe confirmar el valor y origen de cada una, no enviarlas por correo abierto:

- Datos: `DATABASE_URL_LOCAL` o la variable de producción que se acuerde, `REDIS_URL`.
- Autenticación y comunicación interna: `AUTH_SECRET` compartido entre frontend/backend y `INTERNAL_API_SECRET` exclusivo para el worker interno.
- S3/SeaweedFS: `OBJECT_STORAGE_ENDPOINT`, `OBJECT_STORAGE_PUBLIC_ENDPOINT`, `OBJECT_STORAGE_REGION`, `OBJECT_STORAGE_ACCESS_KEY`, `OBJECT_STORAGE_SECRET_KEY`, `OBJECT_STORAGE_BUCKET_NAME`, `OBJECT_STORAGE_BUCKET_BACKUP_DB` y `OBJECT_STORAGE_BUCKET_BACKUP_FILES`.
- Frontend: `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SOCKET_URL`, `NEXT_PUBLIC_OBJECT_STORAGE_URL`, `FRONTEND_URL` y `CORS_ORIGINS` con los orígenes exactos del ambiente.
- SMTP: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` y `SMTP_FROM`, solo si el método de correo ya fue aprobado.
- Microsoft Graph, si TI elige ese método: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` y secreto/certificado de aplicación administrado en el vault, más el permiso y alcance del buzón aprobados.
- Prueba IMAP: `IMAP_HOST`, `IMAP_PORT`, `IMAP_USER`, `IMAP_PASSWORD`, `IMAP_MAILBOX` y marcador de asunto; solo para un buzón de aceptación.

## Secuencia de implementación propuesta

1. **Aprovisionar ambiente de aceptación aislado.** Crear VM/servicios y accesos sin datos reales. Registrar DNS interno o URL de prueba, TLS, reglas de firewall, cuotas y responsables.
2. **Preparar los artefactos.** Revisar el build de Next.js y las imágenes del servidor. Fijar digests y verificar que el arranque reconozca el esquema de la base existente.
3. **Revisar cambios de base de datos.** Generar y revisar migraciones, respaldar primero y aplicar migraciones de forma explícita y repetible. El despliegue no debe realizar cambios de esquema con pérdida sin revisión humana.
4. **Inyectar secretos y variables.** Configurar gestor institucional; comprobar que los valores no aparecen en el repositorio, historial Git, imágenes, salida `docker compose config`, logs ni capturas. Rotar cualquier credencial que haya estado guardada en el repositorio antes de usarla en USC.
5. **Construir y publicar imágenes.** Usar registry aprobado, tags inmutables y digest; escanear dependencias/imagen y guardar el identificador exacto del build probado.
6. **Levantar dependencias privadas y comprobar salud.** PostgreSQL/pgvector, Redis, SeaweedFS y workers deben estar listos antes de enrutar usuarios. Verificar healthchecks, conectividad S3, los tres buckets y persistencia.
7. **Ejecutar matriz de aceptación.** Ejecutar las pruebas unitarias y después los recorridos de UI/API, generación de archivos y correos con buzón de prueba. IMAP solo verifica recepción; el envío debe salir por el worker real de la aplicación.
8. **Validar recuperación.** Restaurar base y documentos en un entorno separado, comparar relaciones, abrir documentos y registrar tiempo/resultado. Un espejo dentro del mismo MinIO/VM no cuenta como copia independiente.
9. **Habilitar usuarios internos primero.** Publicar tras validación de seguridad, TLS, autorizaciones y observabilidad. Comenzar con la red interna; la publicación externa requiere autorización de Seguridad.
10. **Rollback.** Conservar la imagen anterior, la versión de migración y el backup previo; acordar responsable y decisión de reversión. No revertir esquema automáticamente sin revisar compatibilidad.

## Estado y precauciones de despliegue

- No ejecute `docker compose down -v` sobre datos existentes. Si se migra desde MinIO, copie los objetos y verifique integridad y relaciones antes de retirar el volumen anterior.
- Las credenciales deben generarse o aprovisionarse fuera de Git. Si una credencial anterior estuvo versionada, coordine su rotación y la limpieza del historial con su propietario.
- Fije los digests de las imágenes aprobadas para una entrega reproducible. Conserve una copia independiente y pruebe su restauración.
- El piloto local con Mailpit y datos sintéticos verifica la aplicación del correo. No confirma entrega al buzón institucional ni aprobación de plantillas por la USC.

## HTTPS interno o público

TLS cifra la conexión aunque el servicio sea solo interno. Para navegadores sin advertencias, solicite un certificado válido para el dominio aprobado y su cadena de confianza. Un certificado autofirmado requiere distribuir la autoridad de confianza a los equipos autorizados. Para acceso público, Gestión Tecnológica debe aprobar DNS público, firewall o proxy de entrada y revisión de seguridad. Un certificado por sí solo no abre el acceso.

El complemento `docker-compose.server.tls.yml` se activa desde `deploy-server.sh` cuando las dos rutas de certificado están definidas en `.env.server`. Las rutas deben existir en la VM y la clave privada debe tener acceso restringido. Configure también las cuatro URL con el origen HTTPS aprobado.

```dotenv
TLS_CERT_PATH=/ruta/segura/cadena-completa.pem
TLS_KEY_PATH=/ruta/segura/clave-privada.pem
AUTH_URL=https://metrologia.usc.edu.co
FRONTEND_URL=https://metrologia.usc.edu.co
CORS_ORIGINS=https://metrologia.usc.edu.co
OBJECT_STORAGE_PUBLIC_ENDPOINT=https://metrologia.usc.edu.co
```

Después de aprovisionar los archivos, ejecute `./deploy-server.sh validate` y `./deploy-server.sh start`. Compruebe la confianza con `curl -I https://metrologia.usc.edu.co/` desde una red autorizada. Defina con Gestión Tecnológica la renovación y la recarga de Nginx. No publique puertos de PostgreSQL, Redis ni S3.

## Evidencia mínima para autorizar producción

Build identificado por versión y digest, pruebas unitarias e integradas, recorridos críticos aprobados, permisos por rol, documentos cotejados con los formatos USC, correos recibidos en el buzón autorizado, restauración comprobada, TLS/DNS aprobados, secretos rotados cuando corresponda y responsables de monitoreo y reversión definidos.
