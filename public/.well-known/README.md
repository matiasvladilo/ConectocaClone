# `/.well-known/`

Archivos de verificación de dominio para que los enlaces de los correos de
cuenta abran la app en vez del navegador. Vite copia `public/` tal cual a
`build/`, así que basta con desplegar para que queden servidos en la raíz del
sitio.

Contexto completo en [`docs/enlaces-app.md`](../../docs/enlaces-app.md).

## `assetlinks.json` — Android App Links

Creado el 2026-11-25. La huella es la del certificado de **release** de La Oca
(`CN=La Oca, O=La Oca, L=Santiago, C=CL`), sacada del APK firmado con:

```bash
~/Library/Android/sdk/build-tools/*/apksigner verify --print-certs \
  android/app/build/outputs/apk/release/app-release.apk
```

⚠️ **Si algún día se publica en Google Play con Play App Signing activo, esta
huella deja de servir.** Play re-firma el APK con una llave propia de Google, y
hay que reemplazarla por la que aparece en Play Console → Integridad de la app
→ Certificado de la clave de firma de la app. Mientras la distribución sea por
APK instalado a mano, la correcta es esta.

## `apple-app-site-association` — Universal Links de iOS

**Todavía no existe.** Hace falta cuando se activen los Universal Links
(tarea #13). Va sin extensión de archivo y con este contenido, usando el Team
ID `RKNVUP5J38`:

```json
{
  "applinks": {
    "details": [
      {
        "appIDs": ["RKNVUP5J38.info.laoca.app"],
        "components": [
          { "/": "/", "?": { "cuenta": "?*" }, "comment": "Correos de cuenta" }
        ]
      }
    ]
  }
}
```

Además hay que agregar en `netlify.toml` la cabecera que iOS exige, porque el
archivo no tiene extensión y Netlify no acierta el tipo solo:

```toml
[[headers]]
  for = "/.well-known/apple-app-site-association"
  [headers.values]
    Content-Type = "application/json"
```

## Probar que funcionan

Los dos archivos solo surten efecto **una vez desplegados** en el dominio real.
Hoy `https://conectocadev.netlify.app/.well-known/assetlinks.json` devuelve el
`index.html` de la SPA, señal de que todavía no se subió.

```bash
# Android, con la app instalada
adb shell pm get-app-links info.laoca.app
```
