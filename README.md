# Gallo de la Brasa

Juego de combate en 2D (Canvas, sin dependencias) para navegador y Android. Un gallo
de plumas de obsidiana entrena contra un maniquí rúnico. No hay tutorial ni pantallas
previas: en cuanto carga el arte, el gallo ya está en guardia frente al maniquí, a la
distancia justa de un golpe certero.

Abre `index.html` (funciona también desde `file://`).

## Controles

| Acción | Táctil | Teclado |
|---|---|---|
| Avanzar / retroceder | ◀ ▶ (abajo a la izquierda; deslizar el pulgar cambia de dirección) | ← → / A D |
| Paso de precisión | toque corto en ◀ o ▶ | toque corto |
| Salto atrás | doble toque en ◀ | doble toque en ← |
| Garra | botón de garra (abajo a la derecha) | Espacio, J, K, Z, X, Intro |
| Cargar (3 plumas) | mantener la garra y soltar | mantener |
| Pausa / sonido | botones de arriba a la derecha | P o Esc / M |

Moverse y atacar a la vez funciona con dos dedos: cada dedo se sigue por separado.

## Cómo se juega

- **Distancia**: la runa turquesa del maniquí se enciende y sus chevrones convergen al
  estar a la distancia ideal. Golpes: *Certero* (±20 u), *Bueno*, *Rozado* (lejos),
  *Muy cerca*, o *Corto* si el salto no llega.
- **Carga**: mantener la garra enciende las tres plumas una a una. Cargar alarga el
  salto y multiplica los puntos; cualquier distancia entre la de un toque y la de esa
  carga es perfecta.
- **Combos**: atacar durante la flexión del aterrizaje encadena el siguiente golpe
  (búfer de 0,26 s). Cada combo suma +15 % (hasta ×3).
- **Contragolpe**: golpear cuando el maniquí vuelve hacia el gallo da ×1,5.
- **Sobrecarga**: los golpes llenan las venas de fuego del maniquí; al llenarse, +500.

## Estructura

```
index.html            carga los scripts en orden y arranca el juego
js/nucleo.js          ajustes (CFG), utilidades, muelles, registro de eventos
js/recursos.js        carga de atlas y dibujo de piezas con anclas del arte original
js/entrada.js         multitáctil (Pointer Events), teclado y búfer de ataque
js/audio.js           efectos y música procedurales (Web Audio)
js/efectos.js         partículas reutilizadas, fuego en las plumas, estelas, textos
js/gallo.js           rig, planificador de pasos, máquina de estados y ataque
js/maniqui.js         física del maniquí, runa, venas y reacción a los golpes
js/escena.js          cámara, fondo, HUD y controles en pantalla
js/juego.js           bucle con subpasos fijos, hitstop, puntuación y API de pruebas
assets/               atlas WebP optimizados + manifest.js (anclas, plumas, rig)
recursos/originales/  los 55 archivos originales, intactos
tools/build_assets.py genera assets/ a partir de los originales
pruebas/              auditoría automática, prueba táctil y de rendimiento
```

### Animación

- **Rig** para andar, guardia y reposo: cuerpo, cola con muelle y dos patas con IK
  de dos huesos. Los pies se planifican y quedan clavados mientras apoyan, así el
  desplazamiento sale de los pasos (sin patinar). Las caderas bajan lo necesario para
  que ninguna pata se estire más allá de su largo; al andar, los pies se recogen bajo
  el cuerpo.
- **Poses pintadas** para la acción (flexión, impulso, extensión, contacto, primer
  apoyo, recuperación, retroceso), ancladas por el pie de apoyo en el suelo y por el
  centro del torso en el aire. Ningún arte se deforma más allá de un leve aplastamiento
  en anticipaciones y aterrizajes.

### Máquina de estados

`libre` (reposo, respiración, guardia, avance, aproximación, frenado, retroceso) →
`prep` (anticipación) → `carga` → `despegue` → `vuelo` (extensión o ataque fallido) →
`golpe` (contacto + hitstop) → `rebote` → `aterriza` → `flexion` (ventana de combo) →
`recupera` → `libre`. Aparte, `salto` (salto atrás).

El ataque se planifica al despegar: el contacto ocurre en un instante exacto y en el
punto previsto del pecho del maniquí, así no hay colisiones inconsistentes ni golpes
duplicados. El rebote devuelve al gallo a la distancia ideal para encadenar.

### Rendimiento

Simulación en subpasos iguales de como máximo 1/120 s: el juego se comporta igual a
30, 60, 90, 120 o 144 Hz. Dos atlas WebP (1,1 MB en total), partículas en un depósito
fijo de 420, fondo pre-renderizado y resolución dinámica si el dispositivo no llega.

## Regenerar los atlas

```
pip install pillow numpy opencv-python
python3 tools/build_assets.py
```

## Pruebas

```
npm i -D playwright && npx playwright install chromium
pruebas/ejecutar.sh
```

- `auditoria.js [hz]`: 19 escenarios (toques, 3 niveles de carga, fallo por lejanía,
  muy cerca, combos, machacar, búfer en vuelo, salto atrás, atacar andando, cambios
  bruscos de dirección, paradas, simultáneos, pasos de precisión…) con comprobaciones
  en cada fotograma.
- `tactil.js`: dos dedos reales (mover + atacar), deslizar de ▶ a ◀, cancelación del
  sistema, pausa.
- `rendimiento.js`: 20 s de juego intenso con el bucle real en dos resoluciones.

Parámetros de depuración: `?lento=0.25` (cámara lenta) y `?prueba` (paso a paso desde
`window.BRASA_TEST`).
