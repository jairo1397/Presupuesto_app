# Mi presupuesto

Aplicación web para registrar ingresos y egresos y controlar el presupuesto del mes. Son archivos estáticos, sin dependencias ni compilación, y funciona sin conexión.

## Publicar en GitHub Pages

1. Sube estos archivos a la raíz de un repositorio público (con el plan gratuito, Pages solo funciona en repositorios públicos).
2. En **Settings > Pages**, elige **Deploy from a branch**, la rama `main` y la carpeta `/ (root)`.

El repositorio solo contiene la aplicación. Tus movimientos nunca se suben a GitHub.

## Dónde están los datos

En el almacenamiento del navegador de cada dispositivo. No se sincronizan entre dispositivos. En **Ajustes** puedes descargar una copia y restaurarla en otro celular.

## Enlaces de registro rápido

| Parámetro | Ejemplo |
| --- | --- |
| `registrar` | `egreso` o `ingreso` |
| `monto` (opcional) | `12.50` |
| `categoria` (opcional) | `comida` |
| `nota` (opcional) | `menú` |

Ejemplo: `https://USUARIO.github.io/REPOSITORIO/?registrar=egreso&categoria=comida`

El enlace abre el formulario ya rellenado. Para guardar siempre hay que tocar el botón.
