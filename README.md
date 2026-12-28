<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <img src="docs/images/logo-light.svg" width="320" alt="Orinque">
  </picture>
</p>
<h1 align="center">Orinque <a href="https://visox.tech">by Visox</a></h1>
<p align="center">Ponle nombre a cada sesión de Orca, fija las que necesitas y vuelve a ellas con un clic.</p>
<p align="center"><a href="https://orinque.visox.tech">Web</a> · <a href="#inicio">Inicio rápido</a> · <a href="#galeria">Capturas</a> · <a href="#desarrollo">Desarrollo</a> · <a href="docs/SPEC.md">Diseño y límites</a></p>

![Panel de Orinque con dos sesiones fijadas y el resto en orden manual](media/cover.png)

<a id="inicio"></a>

## Inicio rápido

Necesitas [Orca](https://orca.dev) 1.4.323 o posterior y su CLI. Abre una terminal y ejecuta:

```sh
orca plugin install visox-tech/orinque@v1.0.1
```

Revisa los permisos antes de aprobar. Abre **Orinque** desde la boya de la barra lateral. Elige **Workspace** o **Todo**, busca una sesión y selecciona **Fijar** en `···`. Quedará arriba aunque otras reciban mensajes.

Orinque añade un panel independiente. Si usabas la versión local «Mis sesiones», conserva esa instalación: el orden y los alias no se transfieren por instalar la versión pública.

<a id="galeria"></a>

## En acción

### Renombrar sin salir de la lista

![Campo de edición en la sesión seleccionada](media/flow-1.png)

Haz doble clic o pulsa `F2`. `Esc` cancela. En Hermes cambia el título real: usa un nombre único de hasta 100 caracteres. En otros agentes se guarda un alias local. Las capturas muestran el panel real con sesiones de prueba.

### Ordenar por prioridad

![La línea indica dónde se insertará la sesión al soltarla](media/flow-2.png)

Selecciona **Manual** y arrastra desde los puntos de la izquierda. También puedes usar `Alt` + `↑` o `↓`, o el menú `···`. En **Recientes** solo puedes reordenar las fijadas.

- **Abrir:** un clic enfoca la terminal activa o reanuda la sesión cerrada. Si Hermes aparece como **Desconectada**, revisa si sigue activo antes de usar **··· → Reanudar de todas formas**. La confirmación evita abrir otra copia por accidente.
- **Estado de Hermes:** en Windows, Orinque consulta en modo de solo lectura las reservas de ejecución en `state.db` y usa `psutil` del entorno de Hermes para vincular procesos con terminales de Orca. Si no puede verificar la actividad, se guía por Orca. El panel visible se actualiza cada 15 segundos mientras no estés editando.
- **Actualizar:** sincroniza las fijadas de Hermes. Orca entrega hasta 200 sesiones recientes; el panel conserva las fijadas fuera de esa ventana.

### Permisos y datos

Es un plugin comunitario `trusted-worker`: ejecuta código con los permisos de tu usuario. Lee metadatos del historial, consulta espacios y agentes, enfoca terminales, reanuda sesiones y guarda preferencias locales. No necesita el contenido completo de las conversaciones. Consulta los [seis permisos](orca-plugin.json) y la [implementación](src/worker.ts).

Para escribir títulos y fijadas en Hermes usa su entorno Python local en `HERMES_HOME/hermes-agent/venv` (por defecto `%LOCALAPPDATA%/hermes` o `~/.hermes` como raíz). La primera operación puede tardar mientras arranca. Probado en Windows; otras plataformas no se han validado de extremo a extremo.

Para quitarlo: `orca plugin uninstall visox-tech.orinque`. Se pierden el orden y los alias locales, no los cambios ya guardados en Hermes.

<a id="desarrollo"></a>

## Desarrollo

La [web bilingüe](https://orinque.visox.tech) se genera con Astro en [web/](web/). Con Node 24, ejecuta `npm ci` y `npm run dev` dentro de esa carpeta. `npm run build` genera el sitio estático en `web/dist/`.

Desde la raíz, con Orca, Node.js 24 y Edge o Chrome (puedes indicar `BROWSER_PATH`):

```sh
orca plugin validate .
orca plugin types .
orca plugin test .
node tests/panel-navegador.mjs
```

El navegador usa el panel y el servicio reales con Orca y Hermes simulados. Para instalar cambios locales, sube la versión del manifiesto y ejecuta `orca plugin install .`.

| Versión | Cambios |
| --- | --- |
| 1.0.1 | Recuperación de sesiones de Hermes, comprobación de terminales y reanudación manual con confirmación. |
| 1.0.0 | Panel lateral, búsqueda, títulos, fijadas, orden manual y reanudación. |

## Licencia y soporte

[AGPL-3.0-or-later](LICENSE). Proyecto independiente de Visox, sin afiliación oficial con Orca. Para [reportar un problema](https://github.com/visox-tech/orinque/issues), incluye versiones y pasos para reproducirlo. Oculta nombres de sesiones, rutas y credenciales.