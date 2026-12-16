ALTER TABLE recepcion_equipo_detalles
  ADD COLUMN IF NOT EXISTS "ESTADO_CALIBRACION" TEXT,
  ADD COLUMN IF NOT EXISTS "MOTIVO_NO_CALIBRABLE" TEXT;

-- Las bajas lógicas existentes se mantienen como retiros históricos. No se
-- inventa un motivo ni se reclasifican automáticamente como no calibrables.
