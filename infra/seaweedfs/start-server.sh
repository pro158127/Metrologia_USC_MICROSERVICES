#!/bin/sh
set -eu

mkdir -p /etc/seaweedfs
case "$OBJECT_STORAGE_ACCESS_KEY$OBJECT_STORAGE_SECRET_KEY$OBJECT_STORAGE_BACKUP_ACCESS_KEY$OBJECT_STORAGE_BACKUP_SECRET_KEY$OBJECT_STORAGE_BOOTSTRAP_ACCESS_KEY$OBJECT_STORAGE_BOOTSTRAP_SECRET_KEY$OBJECT_STORAGE_BUCKET_NAME$OBJECT_STORAGE_BUCKET_BACKUP_DB$OBJECT_STORAGE_BUCKET_BACKUP_FILES" in
  *[!A-Za-z0-9._-]*) echo "Object storage keys and bucket names may contain only letters, digits, dot, underscore, and hyphen." >&2; exit 1 ;;
esac

# El backend y los workers funcionales solo acceden al bucket principal.
# El worker de respaldos recibe una identidad separada para los tres buckets.
# La identidad bootstrap solo se usa durante el aprovisionamiento inicial.
cat > /etc/seaweedfs/s3.json <<EOF
{"identities":[{"name":"metrologia-app","credentials":[{"accessKey":"$OBJECT_STORAGE_ACCESS_KEY","secretKey":"$OBJECT_STORAGE_SECRET_KEY"}],"actions":["Read:$OBJECT_STORAGE_BUCKET_NAME","Write:$OBJECT_STORAGE_BUCKET_NAME","List:$OBJECT_STORAGE_BUCKET_NAME"]},{"name":"metrologia-backup","credentials":[{"accessKey":"$OBJECT_STORAGE_BACKUP_ACCESS_KEY","secretKey":"$OBJECT_STORAGE_BACKUP_SECRET_KEY"}],"actions":["Read:$OBJECT_STORAGE_BUCKET_NAME","Write:$OBJECT_STORAGE_BUCKET_NAME","List:$OBJECT_STORAGE_BUCKET_NAME","Read:$OBJECT_STORAGE_BUCKET_BACKUP_DB","Write:$OBJECT_STORAGE_BUCKET_BACKUP_DB","List:$OBJECT_STORAGE_BUCKET_BACKUP_DB","Read:$OBJECT_STORAGE_BUCKET_BACKUP_FILES","Write:$OBJECT_STORAGE_BUCKET_BACKUP_FILES","List:$OBJECT_STORAGE_BUCKET_BACKUP_FILES"]},{"name":"metrologia-bootstrap","credentials":[{"accessKey":"$OBJECT_STORAGE_BOOTSTRAP_ACCESS_KEY","secretKey":"$OBJECT_STORAGE_BOOTSTRAP_SECRET_KEY"}],"actions":["Admin:$OBJECT_STORAGE_BUCKET_NAME","Admin:$OBJECT_STORAGE_BUCKET_BACKUP_DB","Admin:$OBJECT_STORAGE_BUCKET_BACKUP_FILES"]}]}
EOF

exec weed server \
  -dir=/data \
  -ip=seaweedfs \
  -s3 \
  -filer \
  -volume.max=0 \
  -master.volumeSizeLimitMB=1024 \
  -s3.port=8333 \
  -s3.config=/etc/seaweedfs/s3.json \
  -s3.port.iceberg=0 \
  -s3.port.lance=0
