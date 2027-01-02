# Kipú

Aplicación web para registrar ingresos y egresos y controlar el presupuesto del mes. Son archivos estáticos, sin compilación, y funciona sin conexión.

## Publicar en GitHub Pages

1. Sube estos archivos a la raíz de un repositorio público (con el plan gratuito, Pages solo funciona en repositorios públicos).
2. En **Settings > Pages**, elige **Deploy from a branch**, la rama `main` y la carpeta `/ (root)`.

El repositorio solo contiene la aplicación. Tus movimientos nunca se suben a GitHub.

## Dónde están los datos

Primero en el almacenamiento del navegador, para que la app abra al instante y funcione sin internet. Si Firebase está configurado y entras con tu cuenta de Google, se sincronizan con Firestore (`cloud.js`).

## Configurar Firebase

1. Crea un proyecto en <https://console.firebase.google.com> con el plan gratuito.
2. En **Authentication > Método de acceso**, activa **Google**.
3. En **Firestore**, crea la base de datos en modo de producción.
4. En **Firestore > Reglas**, pega `firestore.rules` con tu correo en lugar de `TU_CORREO@gmail.com` y publica. No subas tu correo al repositorio.
5. Registra una app web y copia su `firebaseConfig` en `firebase-config.js`.
6. En **Authentication > Configuración > Dominios autorizados**, agrega `USUARIO.github.io`.

`firebaseConfig` puede ser público: el acceso lo deciden las reglas. La carpeta `vendor` contiene el SDK web de Firebase 13.5.1 (licencia Apache 2.0), con las importaciones cambiadas a rutas locales.

## Registrar desde una captura

`captura.js` reconoce el nombre, el monto y la fecha de cada movimiento en una captura de pantalla, como la lista de Yape. La imagen se procesa en el navegador y no se envía ni se guarda. `vendor/ocr` contiene Tesseract.js 7.0.0, tesseract.js-core 6.1.2 y los datos de español `4.0.0_best_int` (licencia Apache 2.0). Si cambias esos archivos, sube la versión de `OCR` en `sw.js`.

## Widget de Android

La app Kipú Widget (código aparte) agrega un widget que guarda directo en Firestore. Se conecta desde **Ajustes > Conectar widget**, que le pasa la sesión de Firebase de este usuario. El widget sigue conectado aunque cierres sesión en la web: se desconecta desde su propia pantalla.

El APK se descarga desde **Ajustes > Descargar widget** (`descargas/registro-rapido.apk`). Para publicar una versión nueva, reemplaza ese archivo por uno firmado con la misma llave.

## Widget de iPhone

`descargas/kipu-iphone.js` es un script para [Scriptable](https://scriptable.app), una app gratuita. Muestra el saldo y registra en la misma cuenta, igual que el de Android. La persona lo copia desde **Ajustes > Copiar código**, y el script debe llamarse `Kipu` para que funcione **Conectar widget**. La llave de la cuenta se guarda en el llavero del iPhone.

Ese archivo se genera: incluye el ícono y el formulario. Si cambia, hay que volver a pegarlo en Scriptable.

## Enlaces de registro rápido

| Parámetro | Ejemplo |
| --- | --- |
| `registrar` | `egreso`, `ingreso` o `ahorro` |
| `monto` (opcional) | `12.50` |
| `categoria` (opcional) | `comida` |
| `nota` (opcional) | `menú` |

Ejemplo: `https://USUARIO.github.io/REPOSITORIO/?registrar=egreso&categoria=comida`

El enlace abre el formulario ya rellenado. Para guardar siempre hay que tocar el botón.

## Créditos

Íconos de [Lucide](https://lucide.dev) (ISC) y tipografía Inter (OFL).
