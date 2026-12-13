# Despliegue interno de prueba en la VM USC

Esta rama prepara un ambiente aislado de aceptación para `metrologia.usc.edu.co`. No es el Compose local ni una configuración aprobada para producción pública.

## Arranque por SSH

Requisitos en la VM: Ubuntu con Docker Engine, el plugin Docker Compose v2, `openssl`, `getent` y acceso de red a los registros de imágenes. El usuario de SSH debe poder ejecutar Docker.

Después de clonar esta rama:

```bash
cd Metrologia_USC_NEXJS
./deploy-server.sh
./deploy-server.sh credentials
./deploy-server.sh status
```

El script verifica que el DNS interno resuelva a una dirección IPv4 privada, genera secretos aleatorios si aún no existe `.env.server`, valida Compose y construye/arranca el ambiente. La configuración y la contraseña inicial se guardan con permisos `0600` en archivos ignorados por Git. La cuenta inicial es `director@usc.edu.co`; la contraseña se consulta por SSH con `./deploy-server.sh credentials` y se debe cambiar tras el primer ingreso.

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

Vuelva al commit desplegado anteriormente y reconstruya la versión anterior solo si es compatible con el esquema ya aplicado. No ejecute `down -v`: borraría las bases y los archivos de MinIO. Si cambió el esquema y no hay compatibilidad hacia atrás, haga una restauración desde el respaldo aprobado o aplique un arreglo hacia delante. La coordinación de la VM corresponde al desarrollador; DNS y firewall corresponden a Gestión Tecnológica.

La interfaz de Mailpit está enlazada solo a `127.0.0.1:8025` en la VM. Desde el computador de administración se puede abrir un túnel SSH local con `ssh -L 8025:127.0.0.1:8025 usuario@IP_DE_LA_VM` y visitar `http://localhost:8025`.

## Red, dominio y correo

- El Compose publica la aplicación por HTTP en el puerto 80. PostgreSQL, Redis y MinIO quedan en la red privada de Docker; el puerto 8025 de Mailpit solo escucha en loopback.
- Gestión Tecnológica debe mantener el registro DNS interno apuntando a la VM y limitar el acceso al puerto 80 a la red USC. El script no cambia DNS ni reglas de firewall; aborta si el nombre no resuelve a una IP privada desde la VM.
- Este ambiente no tiene TLS. No se debe publicar en Internet ni usar credenciales reales mientras continúe en HTTP. Para exposición más amplia, se requiere TLS institucional y una revisión de Seguridad.
- Los correos de prueba se capturan en Mailpit y no llegan a clientes ni a buzones reales. Cuando TI defina el remitente institucional y la integración aprobada, se debe cambiar la configuración SMTP fuera de Git.

## Datos y actualizaciones

- En el primer arranque, `bootstrap` instala dependencias, genera Prisma Client, crea los tres buckets MinIO, sincroniza el esquema en la base nueva y ejecuta el seed. La VM conserva PostgreSQL, Redis, caché del frontend y documentos de MinIO en volúmenes Docker persistentes.
- No se debe conectar este Compose a una base con datos existentes sin revisar primero el esquema, hacer un respaldo y aprobar la migración.
- El seed crea roles, el Director inicial y esquemas de plantillas; no transporta los Excel USC mapeados, sellos ni los datos del entorno local. Cárguelos o impórtelos desde la interfaz durante la aceptación.
- El frontend y el backend se ejecutan en modo desarrollo dentro de esta red privada de prueba. Antes de producción se necesita un flujo de build/runtime de producción, TLS, secretos institucionales, respaldo/restauración comprobado y autorización de Seguridad.
