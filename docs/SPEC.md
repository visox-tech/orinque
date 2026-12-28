# Orinque: diseño del plugin

Estado: **implementada** · 2026-12-27

## Objetivo

Un panel en la barra lateral derecha de Orca para renombrar, fijar y ordenar a mano las sesiones de agentes, sin modificar Orca y sin cerrar las sesiones en curso.

## Qué hace

1. **Lista** las sesiones del workspace activo o de todos, con agente, mensajes, última actividad y si está corriendo. Incluye un buscador por nombre.
2. **Renombrar** con doble clic o desde el menú. Enter guarda y Esc cancela.
   - Hermes: cambia el título real, que también lee el panel original de Orca.
   - Claude, Codex y otros: alias guardado en el plugin, visible solo en este panel. Dejarlo vacío recupera el nombre original.
3. **Fijar** en una sección "Fijadas", siempre arriba.
   - Hermes: usa su propia marca de fijada, compartida con Hermes Desktop.
   - Otros agentes: se guarda en el plugin.
4. **Ordenar** arrastrando, o con "Subir" y "Bajar" en el menú.
   - Las fijadas siempre siguen tu orden manual.
   - El resto tiene un selector: **Manual** (por defecto) o **Recientes**.
   - En Manual, las sesiones nuevas entran arriba y las demás no se mueven solas.
5. **Abrir** con un clic: si ya corre en una terminal de Orca, la enfoca; si no, la reanuda en una terminal nueva.

## Qué no hace

- No cierra, borra ni archiva sesiones, y no escribe texto en terminales.
- No modifica el panel "Agentes" original ni los archivos de Orca.
- No lee el contenido de las conversaciones ni usa la red.

## Diseño

- **Panel**: HTML, CSS y TypeScript sin dependencias, con los colores y el tema de Orca. Es HTML porque los componentes nativos para plugins no documentan arrastre.
- **Worker** (Node): pide la lista con `agent.listSessions`, abre con `agent.resume` y `terminal.focus`, y guarda alias, fijadas y orden en el almacenamiento del plugin.
- **Ayudante de Hermes** (Python del propio Hermes): un proceso que arranca al primer uso y queda abierto. Usa la interfaz de almacenamiento actual de Hermes (`persistence_assembly`, `set_title`, `set_pinned`), nunca SQL directo.

### Por qué un ayudante y no `hermes sessions rename`

Medido en una PC con Windows el 2026-12-27:

| Vía | Tiempo |
|---|---|
| `hermes sessions pinned` (CLI) | 81 s por llamada |
| Librería: importar y abrir una base de prueba existente | 14 s, una sola vez |
| Librería: cada cambio de título después | unos 10 ms |

La interfaz actual (`persistence_assembly`), medida al construir: 13 s de arranque con la PC tranquila y hasta 55 s con la CPU ocupada; después, entre 5 y 105 ms por cambio.
Durante el arranque, el panel muestra el cambio como "Guardando…" y no se bloquea. El ayudante se cierra tras 5 minutos sin uso.

## Permisos que pedirá Orca

Un plugin con worker ejecuta código con acceso completo a la PC. Capacidades declaradas:

| Capacidad | Para qué |
|---|---|
| `history:read` | Listar sesiones (títulos y fechas, no el contenido) |
| `workspace:read` | Saber el workspace activo |
| `workspace:write` | Enfocar la terminal de una sesión |
| `agent:read` | Mostrar si está trabajando o esperando |
| `agent:launch` | Reanudar una sesión |
| `storage:own` | Guardar alias, fijadas y orden |

Si al construir hiciera falta otro permiso, se consulta antes de instalar.

## Casos límite

- **Más de 200 sesiones**: Orca entrega a los plugins solo las 200 más recientes. El panel lo avisa y guarda una copia de los datos de cada fijada, para que no desaparezca.
- **Sesión abierta en otro workspace**: `agent.resume` solo reconoce las del mismo workspace. El plugin busca antes su terminal en todos; si corre y no la encuentra, avisa y no la abre de nuevo.
- **Fijadas hechas en Hermes Desktop**: se traen con el botón Actualizar, para no arrancar el ayudante cada vez que se abre el panel.
- **Título repetido**: Hermes no admite dos iguales. Se muestra el error y se conserva el nombre anterior.
- **Hermes ocupado o el ayudante falla**: se revierte el cambio en pantalla, con aviso y opción de reintentar. Nunca se da por guardado algo que no se guardó.
- **Sesión renombrada mientras corre**: el título se guarda, pero la terminal abierta podría seguir mostrando el anterior. Por comprobar.
- **Sesión que ya no aparece en la lista**: se conserva su posición guardada por si vuelve.
- **Orca o Hermes cambian su API**: el panel muestra el error; las sesiones no dependen del plugin.

## Pruebas

1. Unitarias: orden, fijadas, alias, sesiones nuevas y títulos repetidos.
2. Ayudante contra una base de Hermes temporal, nunca la real.
3. Panel con datos simulados, a varios anchos y en tema claro y oscuro, con capturas revisadas. El arrastre se prueba con ratón real; si no funciona dentro del panel, quedan "Subir" y "Bajar" y se informa.
4. En Orca real: antes y después de instalar se compara la lista de terminales y sus procesos. Deben ser los mismos.
5. Renombrar, fijar y abrir de punta a punta con una sesión de Hermes creada para la prueba.
6. Guardas rotas a propósito: título repetido y ayudante caído deben mostrar error.

## Instalación y reversa

- Se instala con `orca plugin install visox-tech/orinque`, sin reiniciar Orca.
- Desinstalar: `orca plugin uninstall visox-tech.orinque`. Borra alias, fijadas de otros agentes y orden. Los títulos y fijadas de Hermes permanecen.
- Al actualizar Orca, el plugin está fuera de la carpeta de la app. Que las terminales abiertas sobrevivan a la actualización depende de Orca y no está confirmado en Windows.

## Aceptación

- [x] Renombrar, fijar y ordenar persisten al cerrar y reabrir el panel.
- [x] El historial de Orca, que alimenta el panel original, devuelve el título nuevo de una sesión de Hermes.
- [x] Un clic en una sesión activa enfoca su terminal, sin abrir un duplicado.
- [x] Ninguna terminal abierta se cerró ni reinició durante la instalación.

Comprobado el 2026-12-27 con Orca 1.4.323 y una sesión de Hermes creada para la prueba. El arrastre se comprobó con ratón simulado en Edge y a mano dentro de Orca.
