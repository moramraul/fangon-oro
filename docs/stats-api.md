# Estadísticas

## Fichas individuales

`GET /stats/users/:id?edition=<id>` requiere JWT. Sin parámetro utiliza la edición actual. El histórico `edition=global` está disponible para todos los usuarios autenticados tanto en fichas como en clasificaciones. La ficha aplica el mismo bloqueo de publicación que las estadísticas generales. Con `locked: true` solo devuelve el ámbito y los datos del selector de ediciones.

La respuesta disponible contiene `player`, `players`, `summary`, `comparisons`, `best`, `worst`, `history` y `comments`. La lista de participantes de `GET /stats` también está en `players`. Los identificadores y nombres sirven para navegar entre fichas.

El historial incluye solo los eventos oficiales cerrados en los que participó la persona, por fecha de inicio, incluso si obtuvo cero puntos. La posición general y el porcentaje de participación tienen en cuenta todos los eventos computables. Las comparativas usan la media de los demás participantes y el máximo observado, salvo la participación, cuya escala va de 0 a 100. A igualdad de puntos, las actuaciones destacadas se deciden por puesto y después por antigüedad.

Cada comentario incluye únicamente `eventId`, `points` y `justification`. La interfaz cruza estos datos con el historial para ordenar los eventos del más reciente al más antiguo.

## Estadísticas generales

`GET /stats` requiere JWT y utiliza exclusivamente el último snapshot, para la edición seleccionada o para todas las ediciones. No consulta usuarios ni votos actuales y no incorpora eventos abiertos. Los nombres y fotos se conservan aunque se elimine la cuenta original. Por defecto muestra la misma edición que la página principal.

Respuesta: `{ scope, editionId, editionName, editions, calculatedAt, awards }`. Cada título contiene `{ id, title, description, votes, people }`; cada persona incluye `{ id, name, avatar }`. Sin un snapshot con participantes se devuelve `awards: []`; la interfaz muestra «Aun no hay estadísticas para mostrar».

Sin parámetros se muestra la edición abierta. `GET /stats?edition=<id>` consulta una edición concreta y `GET /stats?edition=global` utiliza los totales históricos del `generalRanking` guardado. Las ediciones cerradas utilizan su `finalRanking` inmutable. Las pestañas permiten elegir cada edición o Globales; ninguna consulta utiliza votos en curso. Una edición sin snapshots devuelve títulos vacíos. Los parámetros inválidos devuelven 400.

- Mister 5: máximo contador `fivePointVotes`.
- Mister 3: máximo contador `threePointVotes`.
- Mister 1: máximo de `points - 5 * fivePointVotes - 3 * threePointVotes`. Incluye los votos antiguos de un punto.
- El anti fangón: mínimo número de votos recibidos, sumando los de 5, 3 y 1 punto. No se compara la suma de puntos ni se divide por el número de eventos jugados. Se incluyen personas sin votos que hayan participado en eventos cerrados.

Todos los empates comparten el título. Un máximo de cero no otorga Mister 5/3/1; el anti fangón sí puede corresponder a personas con cero votos. Sin foto se muestran las iniciales. No se requiere modificar snapshots existentes ni añadir una colección.
