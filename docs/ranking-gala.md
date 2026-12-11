# Gala de la clasificación final

La gala se abre desde la pestaña **Ganadores** o desde Inicio después del cierre, en `#/reveal/:editionId`. Al completarse ofrece acceso a los premios y a la clasificación de la edición. El histórico completo sigue en **Clasificaciones**. La edición 2026 con 25 participantes revela cinco cromos al cierre y cinco más a los 30, 60, 90 y 120 minutos. La edición siguiente se sigue creando automáticamente y admite eventos al minuto.

## Calendario y permisos

- El cierre guarda `finalRanking`, premios, `closedAt`, `revealStartedAt`, `revealIntervalSeconds` y `revealBatchSize` en la transacción existente. Las votaciones oficiales de esa edición se cierran dentro de la misma transacción. Se incluyen los votos confirmados y se mantienen las reglas de puntuación y premios. Los eventos de prueba quedan fuera de la clasificación.
- La edición sigue usando los estados `open` y `closed`. Cada consulta calcula el estado de publicación a partir del reloj del servidor y el calendario persistido. Una repetición del cierre devuelve la edición ya cerrada sin regenerar las puntuaciones ni el calendario. Las ediciones cerradas antes de la gala conservan su calendario histórico.
- `GET /editions/:id/gala` requiere sesión. Devuelve `status` (`HIDDEN`, `REVEALING` o `COMPLETE`), `totalParticipants`, `totalBatches`, `currentBatch`, `revealedCount`, `serverNow`, `nextRevealAt`, `resultsAvailableAt`, `nextPositions` y una lista `ranking` con los participantes publicados. En un empate, el orden congelado asigna a cada entrada una casilla visual (`slot`) y conserva su puesto oficial (`position`). Hasta cinco participantes ocupan cada tanda nueva, incluidos los empates que coincidan con un límite.
- Los permisos de administrador permiten consultar la tabla completa desde el perfil. Los resultados y las respuestas de eventos oficiales con edición, y los premios requieren que termine la publicación para los usuarios normales. Se reserva una ventana de 25 segundos desde el desbloqueo final para la animación del ganador. Al terminar esa ventana se publican las clasificaciones, los premios y las estadísticas. La espera de Stats se aplica también a administradores. El voto propio sigue disponible. El backend desbloquea las cinco entradas finales juntas. En ediciones ya cerradas con tandas de cuatro, si sobraría un único participante, se incorpora a la tanda anterior. La vista presenta los cinco puestos de la tanda final en orden descendente, con al menos cinco segundos entre cada cromo y la celebración al revelar el primero.

## Incorporar los 25 cromos

Guarda los PNG en `frontend/public/images/rankings/<edición>/<ID MongoDB del participante>.png`. Los de 2026 ya están en `frontend/public/images/rankings/2026/`. Conserva el ID al sustituir un archivo. Vite copia la carpeta pública al compilar y Render la incluye en el despliegue habitual del frontend.

La gala usa rutas relativas y monta la imagen cuando se revela su puesto. Si el PNG falta o no carga, muestra el emblema del Fangón como respaldo. Los PNG quedan accesibles mediante su URL pública antes de la gala. El backend sigue publicando las entradas y calculando el calendario con sus permisos actuales.

## Prueba local con 10 segundos por tanda

Usa un replica set de MongoDB local. El script de datos exige una URL de loopback y una base vacía cuyo nombre empiece por `fangon_gala_`. Ejecuta el script con el backend apagado. Este ejemplo usa un replica set local llamado `fangonGala` en el puerto 27029.

Si necesitas levantar ese replica set, abre una terminal con los binarios de MongoDB disponibles y ejecuta:

```powershell
$galaMongoData = Join-Path ([System.IO.Path]::GetTempPath()) "fangon-gala-mongo"
New-Item -ItemType Directory -Force $galaMongoData | Out-Null
mongod --dbpath $galaMongoData --replSet fangonGala --bind_ip 127.0.0.1 --port 27029
```

En otra terminal, inicialízalo una sola vez:

```powershell
mongosh "mongodb://127.0.0.1:27029/?directConnection=true" --eval 'rs.initiate({_id:"fangonGala",members:[{_id:0,host:"127.0.0.1:27029"}]})'
```

Cuando el nodo sea primario, ejecuta desde la raíz del proyecto:

```powershell
$env:GALA_TEST_MONGODB_URI = 'mongodb://127.0.0.1:27029/fangon_gala_local?replicaSet=fangonGala'
$env:MONGODB_URI = $env:GALA_TEST_MONGODB_URI
$env:RANKING_REVEAL_INTERVAL_SECONDS = '10'
$env:JWT_SECRET = [guid]::NewGuid().ToString('N')
$env:MAIL_ENABLED = 'false'
$env:PORT = '3019'
$env:FRONTEND_URL = 'http://localhost:5179'
node backend/test/seed-ranking-gala.cjs
npm.cmd --prefix backend run start:dev
```

El script crea la edición, una votación abierta con puntuaciones de ejemplo, 25 cuentas. Imprime los IDs y las credenciales locales. Las cuentas sintéticas muestran la imagen de respaldo. Para preparar otro ensayo, elige otro nombre de base de pruebas.

En otra terminal, desde la raíz del proyecto:

```powershell
$env:VITE_API_URL = '/api'
$env:API_PROXY_TARGET = 'http://localhost:3019'
npm.cmd --prefix frontend run dev -- --port 5179 --strictPort
```

1. Abre `http://localhost:5179`. Entra con `gala.1@example.com` como administrador y con `gala.2@example.com` en otro perfil de navegador. La contraseña local de ambas cuentas es `Gala-local-2026!`.
2. En **Perfil → Gestionar ediciones → Cerrar temporada**, revisa y confirma el diálogo. Abre **Clasificación final** desde Inicio. Verifica los 25 huecos, los primeros cinco cromos, la cuenta atrás y el acceso administrativo a toda la clasificación.
3. Comprueba los bloques en 0, 10, 20, 30 y 40 segundos. Recarga una de las sesiones durante una tanda y deja la otra abierta para ver las animaciones. Al recuperar una pestaña en segundo plano, contrasta su cuenta atrás con la otra sesión. En la última tanda, comprueba el orden de aparición y la celebración.
4. Si reinicias el backend durante la gala, usa la misma URI y el mismo secreto. Puedes arrancarlo con `RANKING_REVEAL_INTERVAL_SECONDS=1800` para comprobar que la edición ya cerrada conserva los 10 segundos. Repetir la petición de cierre como administrador también debe conservar el calendario.
5. Con el usuario normal, inspecciona el JSON de `/editions/:id/gala` y comprueba que solo contiene las entradas visibles. Con la pestaña Red abierta, comprueba que la vista no solicita los PNG de los puestos pendientes. Antes de los 40 segundos, revisa también los resultados y respuestas del evento oficial y los premios. Prueba la cuadrícula con una ventana móvil de dos columnas y una de escritorio.
6. Comprueba que la votación rechaza nuevos votos, la cuenta atrás desaparece y la clasificación continúa disponible después de recargar.

Si falta la variable de intervalo, el backend guarda 1800 segundos al cerrar la edición.


## Repetir el ensayo en la copia ya cerrada

En MongoDB Compass, localiza la edición cerrada de prueba en la colección `editions`. Mantén `status: "closed"` y guarda `revealBatchSize: 5`, `revealIntervalSeconds: 60` y `revealStartedAt` con la fecha y hora actuales en formato BSON Date. Recarga Ganadores. La primera tanda se muestra al instante y la última llega al cuarto minuto.
