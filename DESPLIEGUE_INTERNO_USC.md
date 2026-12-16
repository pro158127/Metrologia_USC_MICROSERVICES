# Despliegue interno de prueba en la VM USC

Esta rama prepara un ambiente aislado de aceptación para `metrologia.usc.edu.co`. No es el Compose local ni una configuración aprobada para producción pública.

## Arranque por SSH

Requisitos en la VM: Ubuntu con Docker Engine, el plugin Docker Compose v2, `openssl`, `getent` y acceso de red a los registros de imágenes. El usuario de SSH debe poder ejecutar Docker.

Después de clonar esta rama, copie primero el archivo SMTP privado desde su computador a la VM. El archivo no está en Git:

```bash
scp .env.smtp metrologia@172.16.161.166:~/Metrologia_USC_NEXJS/.env.smtp
ssh metrologia@172.16.161.166 'chmod 600 ~/Metrologia_USC_NEXJS/.env.smtp'
```

Ajuste usuario, IP o ruta si cambiaron. En la VM, continúe:

```bash
cd Metrologia_USC_NEXJS
chmod 600 .env.smtp
./deploy-server.sh
./deploy-server.sh credentials
./deploy-server.sh status
```

El archivo `.env.smtp` debe contener `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER`, `SMTP_PASSWORD` y, opcionalmente, `SMTP_FROM`. Use una contraseña de aplicación de Google, no la contraseña normal de la cuenta. El script verifica que el usuario y la contraseña estén configurados antes de iniciar. La cuenta remitente debe autorizar el envío. El despliegue valida que el DNS interno resuelva a una dirección IPv4 privada, genera los demás secretos aleatorios si aún no existe `.env.server`, valida Compose y construye/arranca el ambiente. Los secretos se guardan en archivos ignorados por Git con permisos `0600`. La cuenta inicial es `director@usc.edu.co`; la contraseña se consulta por SSH con `./deploy-server.sh credentials` y se debe cambiar tras el primer ingreso.

Comandos disponibles:

```bash
./deploy-server.sh validate
./deploy-server.sh status
./deploy-server.sh logs
./deploy-server.sh credentials
```

## Comprobación y reversión

Después del arranque, confirme desde la VM:

```bash
./deploy-server.sh status
curl -fsS http://metrologia.usc.edu.co/Login >/dev/null
curl -fsS http://metrologia.usc.edu.co/api/auth/providers >/dev/null
```

Los servicios `backend`, `frontend`, PostgreSQL y Redis deben aparecer saludables/activos. Luego ingrese con la cuenta Director y compruebe un recorrido de prueba antes de cargar información institucional.

Si falla la validación funcional, detenga el proyecto conservando los datos:

```bash
docker compose --env-file .env.server -f docker-compose.server.yml stop
```

Vuelva al commit desplegado anteriormente y reconstruya la versión anterior solo si es compatible con el esquema ya aplicado. No ejecute `down -v`: borraría las bases y los objetos persistidos de SeaweedFS. Si cambió el esquema y no hay compatibilidad hacia atrás, haga una restauración desde el respaldo aprobado o aplique un arreglo hacia delante. La coordinación de la VM corresponde al desarrollador; DNS y firewall corresponden a Gestión Tecnológica.

## Red, dominio y correo

- El Compose publica la aplicación por HTTP en el puerto 80. PostgreSQL, Redis y SeaweedFS (S3, puerto interno 8333) quedan en la red privada de Docker; no se publica la consola de SeaweedFS. Mailpit no forma parte de este despliegue.
- Gestión Tecnológica debe mantener el registro DNS interno apuntando a la VM y limitar el acceso al puerto 80 a la red USC. El script no cambia DNS ni reglas de firewall; aborta si el nombre no resuelve a una IP privada desde la VM.
- El acceso web continúa en HTTP y debe limitarse a la red interna USC. La conexión entre la aplicación y Gmail usa SMTP con STARTTLS. Los correos se envían a destinatarios reales; haga las pruebas iniciales solo con un buzón controlado y datos ficticios.
- `.env.smtp` contiene credenciales reales y no se sube al repositorio. Manténgalo con permisos `0600`, transfiéralo por SSH/SCP y rote la contraseña de aplicación si el archivo queda expuesto. No pegue esas credenciales en terminales compartidas, tickets ni chats.

## Datos y actualizaciones

- En el primer arranque, `bootstrap` instala dependencias, genera Prisma Client, crea los tres buckets de SeaweedFS con la identidad limitada a esos buckets, sincroniza el esquema en la base nueva y ejecuta el seed. La VM conserva PostgreSQL, Redis, caché del frontend y objetos de SeaweedFS en volúmenes Docker persistentes.
- El cambio de MinIO a SeaweedFS no copia objetos automáticamente. Si ya existen archivos en el volumen MinIO de la VM, respáldelos y migre/verifique esos objetos antes de retirar el contenedor o volumen anterior. No ejecute `docker compose down -v` durante la migración.
- No se debe conectar este Compose a una base con datos existentes sin revisar primero el esquema, hacer un respaldo y aprobar la migración.
- El seed crea roles, el Director inicial y esquemas de plantillas; no transporta los Excel USC mapeados, sellos ni los datos del entorno local. Cárguelos o impórtelos desde la interfaz durante la aceptación.
- El frontend y el backend se ejecutan en modo desarrollo dentro de esta red privada de prueba. Antes de producción se necesita un flujo de build/runtime de producción, TLS, secretos institucionales, respaldo/restauración comprobado y autorización de Seguridad.
