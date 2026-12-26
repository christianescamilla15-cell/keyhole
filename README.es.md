# Keyhole

[![ci](https://github.com/christianescamilla15-cell/keyhole/actions/workflows/ci.yml/badge.svg)](https://github.com/christianescamilla15-cell/keyhole/actions/workflows/ci.yml)
[![security](https://github.com/christianescamilla15-cell/keyhole/actions/workflows/security.yml/badge.svg)](https://github.com/christianescamilla15-cell/keyhole/actions/workflows/security.yml)
[![Licencia](https://img.shields.io/badge/licencia-MIT-blue.svg)](LICENSE)

[English](README.md) · **Español**

**Si te roban una llave de los datos de tus clientes, ¿a cuántos clientes pierdes?**

Casi siempre, a todos. La mayoría de las fugas no rompe ningún cifrado: usa una llave que funciona. Keyhole es la única
puerta a los datos personales de una empresa. Las aplicaciones preguntan por una persona a la vez y dicen para qué, y cada
llave tiene un precio que se conoce antes de entregarla: *si la roban, 20 personas por hora, 60 por día, y sólo su nombre y
el final de su teléfono.*

[![Una llave robada en dos puertas: la de siempre pierde a 1,000 personas y Keyhole a 20](docs/img/demo-es.png)](https://ch-demo-keyhole.vercel.app/?lang=es)

**[Roba una llave y pruébala en tu navegador](https://ch-demo-keyhole.vercel.app/?lang=es)**: 1,000 personas detrás de dos
puertas, nueve formas de atacarlas y espacio para escribir la tuya. Es el mismo código que corre en el servidor.

## Qué se lleva un ladrón

Los mismos nueve ataques contra una API común con su base de datos, y contra esto. `node attacks/run.ts` los repite.

| Alguien… | API común | Keyhole | Qué lo detuvo |
| --- | ---: | ---: | --- |
| tiene una llave válida y prisa | 1,000 | 20 | el límite de personas distintas por hora |
| tiene una llave válida y paciencia | 1,000 | 73 | un señuelo: una persona que no existe y a la que nadie tiene por qué buscar |
| encuentra una llave de hace cuatro años | 1,000 | 0 | las llaves se vencen |
| copia la base de datos | 1,000 | 0 | cada persona está cifrada con su propia llave |
| falsifica una firma | 1,000 | 0 | nada en el mensaje dice cómo revisarlo |
| trabaja ahí y abre la puerta por su cuenta | 1,000 | 0 | hacen falta dos |
| graba un mensaje y lo repite | 1 | 0 | cada uno sirve una vez |
| pide un dato que su aplicación no necesita | 1 | 0 | los permisos van por finalidad |
| mira a una persona y borra el rastro | 1, sin que se note | 1, **y se nota** | un registro que no se puede editar a escondidas |

El ladrón paciente depende de la suerte. En 60 intentos, la mitad se llevó 65 personas o menos, y el más afortunado, 286.

Los ataques salen de [lo que fue noticia en 2026](docs/2026.md) (en inglés, como el resto de los documentos).

## Pruébalo

Sólo necesitas Docker:

```bash
git clone https://github.com/christianescamilla15-cell/keyhole && cd keyhole
docker compose up -d --build --wait
docker compose run --rm ask M100467
```

```
M100467  {"name":"Olivia Rosales Yáñez","phone":"••••5676","email":"o••••@example.com"}
```

Pregunta por más de 20 personas y mira qué pasa: `docker compose run --rm ask $(seq -f 'M100%03g' 110 140)`. Al terminar,
`docker compose down -v`.

## Cómo la usa una aplicación

```ts
import { Keyhole } from 'keyhole';

const people = new Keyhole({ url, id: 'app:help-desk', signingKey, gatewayKey });

const person = await people.ask({
  purpose: 'support',
  case: 'CASE-1042',
  find: { member: 'M100467' },
  fields: ['name', 'phone'],
});
```

No hay forma de pedir una lista. Un solo dato que no sea de esa finalidad rechaza la pregunta completa.

## Cómo se maneja

[![La consola: una propuesta para aflojar los límites, con lo que costaría cada llave antes y después](docs/img/console-es.png)](https://ch-demo-keyhole.vercel.app/console/?lang=es)

Una persona propone; otra ve cuánto costaría, llave por llave, y aprueba. Para detener una llave basta una. La
[consola](https://ch-demo-keyhole.vercel.app/console/?lang=es) y el comando `keyhole` hacen lo mismo:

```
$ keyhole look
1000 people, period 1
  app:help-desk  active, until 2027-03-24
    support: if stolen, 20 people an hour, 60 a day, 1800 at most in 90 days (name; part of email, phone)
$ keyhole who-saw member=M100467
2026-12-24T17:36:13.918Z  help-desk  answered  support CALL-4471  email, name, phone
```

## Cómo funciona

```
 aplicación ── sellado y firmado ─▶  PUERTA  ──▶ ¿la llave sirve? ¿es su finalidad? ¿le quedan personas?
                                       │         ¿es un señuelo?          (y sólo entonces abre algo)
 operadores ── dos para abrir ──────▶  │
               uno para detener        ├──▶ PostgreSQL     cada persona cifrada con su propia llave
                                       ├──▶ KMS o carpeta  la llave maestra que abre ésas, nueva cada periodo
                                       └──▶ registro       encadenado y firmado, con copia de las firmas en otro lado
```

- **Cuenta personas distintas, no llamadas.** Preguntar dos veces por la misma no gasta, así que al trabajo honesto no se le acaba.
- **Borrar es definitivo.** A una persona se le borra destruyendo su llave. Al cerrar el periodo, tampoco abren los respaldos viejos.
- **Los rechazos se explican a quien la maneja, no al ladrón.** Sin una llave válida hay una sola respuesta, siempre igual.
- **La criptografía es la estándar**, la de la plataforma, y no una mía: HPKE (RFC 9180) y firmas HTTP (RFC 9421) sobre
  WebCrypto, revisadas contra los ejemplos que publican sus autores.
- **Una dependencia en el servidor**, el conector de PostgreSQL. Una segunda, sólo si se usa AWS KMS.

Las razones de cada decisión están en [docs/adr](docs/adr).

## Cómo se prueba

- **46 sabotajes.** `herramientas/sabotage.ts` quita las defensas de una en una, y cada vez alguna prueba tiene que quejarse.
- **El precio se revisa con un ladrón** que conoce los límites y escoge el mejor momento para cada pregunta. Nunca consigue una persona más.
- **Se le mata a medio camino**, una y otra vez, contra PostgreSQL 16, 17 y 18 reales, y el registro sigue cuadrando.
- **Dos copias en un clúster real de Kubernetes** comparten un solo límite, y una actualización no pierde preguntas: 40 de 40.
- **La consola y la demo**, en un navegador real y con revisión de accesibilidad.

## Lo que no hace

- No protege de quien controle la puerta mientras corre, ni de dos operadores de acuerdo. [Todos los límites](docs/THREAT_MODEL.md).
- Ninguna empresa de seguridad la ha revisado y no ha estado en producción. No le metas personas reales sin hacer lo primero.
  [Lo que necesita quien la revise](docs/REVIEW.md) está listo, con los lugares donde yo miraría primero (en inglés).
- La parte de AWS se probó contra un emulador de KMS, y su Terraform contra respuestas simuladas. Nunca en una cuenta real.
- Las preguntas de una misma llave esperan su turno. Es lo que hace exacto el límite.
- No sirve para analizar a todos a la vez. Eso necesita otra puerta.

## Más

[A quién aguanta](docs/THREAT_MODEL.md) · [Cómo operarla](docs/RUNBOOK.md) · [Lo que pide la ley](docs/PRIVACY.md) ·
[2026 en ataques](docs/2026.md) · [Para quien la revise](docs/REVIEW.md) · [Avisar de una falla](SECURITY.md) · [Cambios](CHANGELOG.md)

Las personas, la aseguradora y los números de los ejemplos son inventados. Licencia MIT.
