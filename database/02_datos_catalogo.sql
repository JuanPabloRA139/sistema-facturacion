BEGIN;
-- Renombrar únicamente las filas que conservan el texto original de la demo.
UPDATE caracteristicas c SET nombre = b.nombre
FROM semilla_caracteristicas b
WHERE c.codigo = 'C' || b.numero AND c.nombre = 'Característica de prueba ' || b.numero;

INSERT INTO caracteristicas (codigo, nombre)
SELECT 'C' || b.numero, b.nombre
FROM semilla_caracteristicas b
WHERE NOT EXISTS (SELECT 1 FROM caracteristicas c WHERE c.codigo = 'C' || b.numero)
ORDER BY b.numero
ON CONFLICT (codigo) DO NOTHING;

UPDATE servicios s SET nombre = b.nombre
FROM semilla_servicios b
WHERE s.codigo = 'S' || b.numero AND s.nombre = 'Servicio de prueba ' || b.numero;

-- Solo los servicios nuevos reciben la tarifa y la asignación iniciales.
WITH nuevos AS (
    INSERT INTO servicios (codigo, nombre, precio)
    SELECT 'S' || b.numero, b.nombre, 100 + b.numero * 5
    FROM semilla_servicios b
    WHERE NOT EXISTS (SELECT 1 FROM servicios s WHERE s.codigo = 'S' || b.numero)
    ORDER BY b.numero
    ON CONFLICT (codigo) DO NOTHING
    RETURNING servicio_id, codigo
)
INSERT INTO caracteristicas_servicio (servicio_id, caracteristica_id)
SELECT s.servicio_id, c.caracteristica_id
FROM nuevos s
JOIN semilla_servicios b ON s.codigo = 'S' || b.numero
JOIN caracteristicas c ON c.codigo = 'C' || b.caracteristica;

DROP TABLE semilla_servicios;
DROP TABLE semilla_caracteristicas;
COMMIT;
