const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { MongoClient, ObjectId } = require('mongodb');
const { URI, NOMBRE_BD, SECRETO, PUERTO } = require('./config');

const UPLOADS = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });

const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(session({ secret: SECRETO, resave: false, saveUninitialized: false }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOADS));

let db;
const col = (n) => db.collection(n);

// ---------- utilidades ----------
const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nl2br = (s) => e(s).replace(/\n/g, '<br>');
const oid = (s) => (/^[a-f0-9]{24}$/i.test(s || '') ? new ObjectId(s) : null);
const fecha = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const ah = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const flash = (req, m) => { req.session.msg = m; };

function requiereLogin(req, res, next) {
  if (!req.session.user) return res.redirect('/login?next=' + encodeURIComponent(req.originalUrl));
  next();
}
function requiereAdmin(req, res, next) {
  if (!req.session.user) return res.redirect('/login?next=/admin');
  if (req.session.user.rol !== 'admin') return res.status(403).send('Solo para administradores.');
  next();
}

function layout(req, titulo, cuerpo) {
  const u = req.session.user;
  const msg = req.session.msg; delete req.session.msg;
  const nav = '<a href="/">Inicio</a><a href="/adopta">Adopta</a><a href="/pedir-ayuda">Pedir ayuda</a><a href="/historias">Historias</a>'
    + (u ? '<a href="/perfil">Mi perfil</a>' + (u.rol === 'admin' ? '<a href="/admin">Administración</a><a href="/admin/animales">CRUD Animales</a>' : '') + '<a class="btn sm" href="/logout">Cerrar sesión</a>'
      : '<a href="/registro">Crear cuenta</a><a class="btn sm" href="/login">Iniciar sesión</a>');
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(titulo)} · Huellitas</title><link rel="stylesheet" href="/estilo.css"></head><body>
<header><div class="wrap"><a class="logo" href="/">🐾 Huellitas</a><nav>${nav}</nav></div></header>
<main class="wrap">${msg ? `<p class="aviso" role="status">${e(msg)}</p>` : ''}${cuerpo}</main>
<footer><div class="wrap">Huellitas conecta personas con animales que necesitan ayuda. No procesa pagos, no da diagnósticos médicos ni es un servicio de emergencias veterinarias.</div></footer></body></html>`;
}
const page = (req, res, titulo, cuerpo, status = 200) => res.status(status).send(layout(req, titulo, cuerpo));

function etiqueta(a) {
  return a.estado === 'adoptado' ? '<span class="tag">Adoptado</span>'
    : a.situacion === 'ayuda' ? '<span class="tag urgent">Necesita ayuda</span>' : '<span class="tag">En adopción</span>';
}
function tarjeta(a) {
  const img = a.foto ? `<img src="/uploads/${e(a.foto)}" alt="Foto de ${e(a.nombre)}">`
    : `<div class="pic" aria-hidden="true">${a.especie === 'gato' ? '🐱' : '🐶'}</div>`;
  return `<article class="card">${img}<div class="body"><h3>${e(a.nombre)}</h3><p class="muted">${e(a.sexo)} · ${e(a.edad)} · ${e(a.tamano)}</p>${etiqueta(a)}<p><a class="btn sm" href="/animal/${a._id}">Ver perfil</a></p></div></article>`;
}

// ---------- subida de fotos ----------
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOADS,
    filename: (req, f, cb) => cb(null, crypto.randomBytes(8).toString('hex') + '.' + EXT[f.mimetype]),
  }),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (req, f, cb) => (EXT[f.mimetype] ? cb(null, true) : cb(new Error('FORMATO'))),
});

// ---------- páginas públicas ----------
app.get('/', ah(async (req, res) => {
  const ult = await col('animales').find({ estado: 'aprobado' }).sort({ creado: -1 }).limit(3).toArray();
  page(req, res, 'Inicio', `<section class="hero"><div><h1>Dale un hogar a un animalito de la calle</h1>
<p>Ellos también merecen amor. Mira quién busca familia o necesita ayuda hoy.</p>
<a class="btn" href="/adopta">🐾 Quiero adoptar</a> <a class="btn alt" href="/pedir-ayuda">Pedir ayuda</a></div><div class="pic" aria-hidden="true">🐶</div></section>
<h2>Últimas publicaciones</h2><div class="grid">${ult.map(tarjeta).join('') || '<p class="muted">Aún no hay publicaciones aprobadas.</p>'}</div>
<h2>¿Por qué adoptar?</h2><p>Adoptar no solo cambia la vida de un animal: también llena tu vida de amor y compañía.</p>`);
}));

app.get('/adopta', ah(async (req, res) => {
  const esp = ['perro', 'gato'].includes(req.query.especie) ? req.query.especie : '';
  const sit = ['adopcion', 'ayuda'].includes(req.query.situacion) ? req.query.situacion : '';
  const filtro = { estado: 'aprobado' };
  if (esp) filtro.especie = esp;
  if (sit) filtro.situacion = sit;
  const lista = await col('animales').find(filtro).sort({ creado: -1 }).toArray();
  const chip = (t, k, v) => {
    const q = { especie: esp, situacion: sit }; const on = q[k] === v; q[k] = v;
    return `<a class="${on ? 'on' : ''}" href="/adopta?${new URLSearchParams(q)}">${t}</a>`;
  };
  page(req, res, 'Adopta', `<h2>Animalitos en la comunidad</h2><p class="muted">Publicaciones revisadas por la persona administradora.</p>
<div class="chips">${chip('Todos', 'especie', '')}${chip('Perros', 'especie', 'perro')}${chip('Gatos', 'especie', 'gato')}
${chip('Cualquier situación', 'situacion', '')}${chip('En adopción', 'situacion', 'adopcion')}${chip('Necesitan ayuda', 'situacion', 'ayuda')}</div>
<div class="grid">${lista.map(tarjeta).join('') || '<p>No hay publicaciones con esos filtros.</p>'}</div>`);
}));

app.get('/historias', ah(async (req, res) => {
  const l = await col('animales').find({ estado: 'adoptado' }).sort({ creado: -1 }).toArray();
  page(req, res, 'Historias', `<h2>Historias de casos resueltos</h2><p class="muted">Aquí aparecen los animales que ya encontraron hogar.</p>
<div class="grid">${l.map(tarjeta).join('') || '<p>Todavía no hay casos resueltos. Pronto habrá historias.</p>'}</div>`);
}));

// ---------- detalle de un animal ----------
app.get('/animal/:id', ah(async (req, res) => {
  const id = oid(req.params.id);
  const a = id && await col('animales').findOne({ _id: id, estado: { $in: ['aprobado', 'adoptado'] } });
  if (!a) return page(req, res, 'No encontrado', '<p>Publicación no encontrada. <a href="/adopta">Volver</a></p>', 404);
  const u = req.session.user; let fav = false, ayudo = false;
  if (u) {
    const yo = await col('usuarios').findOne({ _id: new ObjectId(u.id) });
    fav = (yo?.favoritos || []).some((x) => x.equals(id));
    ayudo = (a.ayudantes || []).some((x) => x.toString() === u.id);
  }
  const ups = [...(a.actualizaciones || [])].reverse();
  const accion = a.estado !== 'aprobado' ? '' : a.situacion === 'adopcion'
    ? `<a class="btn" href="/solicitud/${id}">🐾 Quiero adoptar</a>`
    : `<button class="btn" formaction="/animal/${id}/ayudar" ${ayudo ? 'disabled' : ''}>${ayudo ? 'Ya ofreciste ayuda' : 'Quiero ayudar'}</button>`;
  page(req, res, a.nombre, `<p><a href="/adopta">← Volver</a></p>
<section class="two"><div>${a.foto ? `<img class="foto" src="/uploads/${e(a.foto)}" alt="Foto de ${e(a.nombre)}">` : `<div class="pic" style="font-size:8rem" aria-hidden="true">${a.especie === 'gato' ? '🐱' : '🐶'}</div>`}</div>
<div><h1>${e(a.nombre)}</h1><p><span class="tag">${e(a.sexo)}</span><span class="tag">${e(a.edad)}</span><span class="tag">${e(a.tamano)}</span>${etiqueta(a)}</p>
<p class="muted">📍 Ubicación aproximada: ${e(a.ubicacion)}</p><p>${nl2br(a.descripcion)}</p>
<form method="post" style="display:flex;gap:8px;flex-wrap:wrap">${accion}<button class="btn alt" formaction="/animal/${id}/fav">${fav ? '❤️ Guardado' : '🤍 Guardar'}</button></form></div></section>
<section class="two"><div class="panel"><h3>Actualizaciones</h3>${ups.map((x) => `<div class="cm">${e(x.texto)}<br><span class="muted">${fecha(x.creado)}</span></div>`).join('') || '<p class="muted">Aún no hay actualizaciones.</p>'}</div>
<div class="panel"><h3>Comentarios</h3>${(a.comentarios || []).map((c) => `<div class="cm"><strong>${e(c.nombre)}</strong><br>${nl2br(c.texto)}</div>`).join('')}
<form method="post" action="/animal/${id}/comentar"><label for="t">Tu comentario</label><textarea id="t" name="texto" rows="2" required></textarea><p><button class="btn sm">Publicar comentario</button></p></form></div></section>`);
}));

app.post('/animal/:id/comentar', requiereLogin, ah(async (req, res) => {
  const id = oid(req.params.id); const u = req.session.user; const t = (req.body.texto || '').trim();
  if (id && t) await col('animales').updateOne({ _id: id }, { $push: { comentarios: { usuario_id: new ObjectId(u.id), nombre: u.nombre, texto: t, creado: new Date() } } });
  res.redirect('/animal/' + req.params.id);
}));
app.post('/animal/:id/fav', requiereLogin, ah(async (req, res) => {
  const id = oid(req.params.id); const uid = new ObjectId(req.session.user.id);
  if (id) {
    const yo = await col('usuarios').findOne({ _id: uid });
    const ya = (yo?.favoritos || []).some((x) => x.equals(id));
    await col('usuarios').updateOne({ _id: uid }, ya ? { $pull: { favoritos: id } } : { $addToSet: { favoritos: id } });
  }
  res.redirect('/animal/' + req.params.id);
}));
app.post('/animal/:id/ayudar', requiereLogin, ah(async (req, res) => {
  const id = oid(req.params.id);
  if (id) await col('animales').updateOne({ _id: id }, { $addToSet: { ayudantes: new ObjectId(req.session.user.id) } });
  flash(req, 'Gracias por ofrecer ayuda.'); res.redirect('/animal/' + req.params.id);
}));

// ---------- solicitud de adopción ----------
app.get('/solicitud/:id', requiereLogin, ah(async (req, res) => {
  const id = oid(req.params.id);
  const a = id && await col('animales').findOne({ _id: id, estado: 'aprobado', situacion: 'adopcion' });
  if (!a) return page(req, res, 'No disponible', '<p>Esta mascota no está disponible para adopción. <a href="/adopta">Volver</a></p>', 404);
  page(req, res, 'Solicitud de adopción', `<section class="panel estrecho"><h2>Solicitud de adopción</h2><p class="muted">Cuéntanos sobre ti y el hogar que le darás a ${e(a.nombre)}.</p>
<form method="post"><label for="t">Teléfono *</label><input id="t" name="telefono" required>
<label for="v">Tipo de vivienda</label><select id="v" name="vivienda"><option>Casa con patio</option><option>Casa sin patio</option><option>Departamento</option></select>
<label for="m">¿Por qué quieres adoptar a ${e(a.nombre)}? *</label><textarea id="m" name="motivo" rows="3" required></textarea>
<p><label style="font-weight:400"><input type="checkbox" name="acepto" required> Acepto los términos y condiciones</label></p>
<button class="btn" style="width:100%">Enviar solicitud</button></form></section>`);
}));
app.post('/solicitud/:id', requiereLogin, ah(async (req, res) => {
  const id = oid(req.params.id); const u = req.session.user; const b = req.body;
  const a = id && await col('animales').findOne({ _id: id, estado: 'aprobado', situacion: 'adopcion' });
  if (!a || !b.acepto || !(b.telefono || '').trim() || !(b.motivo || '').trim()) return res.redirect('/solicitud/' + req.params.id);
  await col('solicitudes').insertOne({
    animal_id: id, animal_nombre: a.nombre, usuario_id: new ObjectId(u.id), persona: u.nombre, correo: u.correo,
    telefono: b.telefono.trim(), vivienda: b.vivienda || '', motivo: b.motivo.trim(), estado: 'en proceso', creado: new Date(),
  });
  flash(req, 'Solicitud enviada. Te contactarán pronto.'); res.redirect('/perfil');
}));

// ---------- pedir ayuda ----------
function formAyuda(req, res, err = '') {
  page(req, res, 'Pedir ayuda', `<section class="two"><div><h2>Pedir ayuda para un animalito</h2>
<p>¿Viste un perro o gato enfermo, lesionado o en la calle? Cuéntanos dónde está y cómo se ve. La persona administradora revisa cada reporte antes de publicarlo.</p>
<p class="muted">Huellitas no es un servicio de emergencias veterinarias ni da diagnósticos. Si el animal está grave, llama también a una clínica cercana.</p></div>
<div class="panel">${err ? `<p class="error">${e(err)}</p>` : ''}<form method="post" enctype="multipart/form-data">
<label for="n">Nombre o cómo lo llamas</label><input id="n" name="nombre">
<label for="e">Especie</label><select id="e" name="especie"><option value="perro">Perro</option><option value="gato">Gato</option></select>
<label for="s">Sexo</label><select id="s" name="sexo"><option>Por confirmar</option><option>Hembra</option><option>Macho</option></select>
<label for="ed">Edad aproximada</label><input id="ed" name="edad" placeholder="Ej. 3 meses">
<label for="tm">Tamaño</label><select id="tm" name="tamano"><option>Por confirmar</option><option>Pequeño</option><option>Mediano</option><option>Grande</option></select>
<label for="c">Situación *</label><select id="c" name="condicion"><option>Enfermo</option><option>Lesionado</option><option>En situación de calle</option><option>Disponible para adopción</option></select>
<label for="u">Ubicación aproximada *</label><input id="u" name="ubicacion" required placeholder="Colonia o punto de referencia">
<label for="d">Descripción *</label><textarea id="d" name="descripcion" rows="3" required></textarea>
<label for="f">Fotografía (JPG, PNG o WEBP)</label><input id="f" type="file" name="foto" accept="image/*">
<p><button class="btn">Enviar reporte</button></p></form></div></section>`);
}
app.get('/pedir-ayuda', requiereLogin, (req, res) => formAyuda(req, res));
app.post('/pedir-ayuda', requiereLogin,
  (req, res, next) => upload.single('foto')(req, res, (err) => (err ? formAyuda(req, res, 'La foto debe ser JPG, PNG o WEBP de máximo 3 MB.') : next())),
  ah(async (req, res) => {
    const b = req.body; const u = req.session.user;
    if (!(b.ubicacion || '').trim() || !(b.descripcion || '').trim()) return formAyuda(req, res, 'Completa la ubicación y la descripción.');
    await col('animales').insertOne({
      usuario_id: new ObjectId(u.id), por: u.nombre, nombre: (b.nombre || '').trim() || 'Sin nombre',
      especie: b.especie === 'gato' ? 'gato' : 'perro', sexo: b.sexo || 'Por confirmar', edad: (b.edad || '').trim() || 'Por confirmar',
      tamano: b.tamano || 'Por confirmar', situacion: b.condicion === 'Disponible para adopción' ? 'adopcion' : 'ayuda', condicion: b.condicion || '',
      ubicacion: b.ubicacion.trim(), descripcion: b.descripcion.trim(), foto: req.file ? req.file.filename : null,
      estado: 'pendiente', creado: new Date(), actualizaciones: [], comentarios: [], ayudantes: [],
    });
    flash(req, 'Reporte enviado. Será revisado antes de publicarse.'); res.redirect('/perfil');
  }));

// ---------- perfil ----------
app.get('/perfil', requiereLogin, ah(async (req, res) => {
  const u = req.session.user; const uid = new ObjectId(u.id);
  const sol = await col('solicitudes').find({ usuario_id: uid }).sort({ creado: -1 }).toArray();
  const yo = await col('usuarios').findOne({ _id: uid }); const ids = yo?.favoritos || [];
  const fav = ids.length ? await col('animales').find({ _id: { $in: ids } }).toArray() : [];
  const rep = await col('animales').find({ usuario_id: uid }).sort({ creado: -1 }).toArray();
  page(req, res, 'Mi perfil', `<section class="two"><div class="panel"><h2>Mi perfil</h2><p><strong>${e(u.nombre)}</strong></p><h3>Mis reportes</h3>
${rep.map((r) => `<div class="cm">${e(r.nombre)} · <span class="tag">${e(r.estado)}</span></div>`).join('') || '<p class="muted">Aún no has enviado reportes.</p>'}</div>
<div><div class="panel"><h3>Mis solicitudes</h3>${sol.map((s) => `<div class="cm"><strong>${e(s.animal_nombre)}</strong> · ${e(s.estado)}<br><span class="muted">${fecha(s.creado)}</span> · <a href="/animal/${s.animal_id}">Ver detalles</a></div>`).join('') || '<p class="muted">Aún no has enviado solicitudes. <a href="/adopta">Explora Adopta</a>.</p>'}</div>
<div class="panel"><h3>Favoritos</h3>${fav.map((f) => `<div class="cm"><a href="/animal/${f._id}">${e(f.nombre)}</a></div>`).join('') || '<p class="muted">Toca “Guardar” en una publicación para verla aquí.</p>'}</div></div></section>`);
}));

// ---------- cuenta ----------
app.get('/registro', (req, res) => formRegistro(req, res));
function formRegistro(req, res, err = '', b = {}) {
  page(req, res, 'Crear cuenta', `<section class="panel estrecho"><h2>Crear cuenta</h2>${err ? `<p class="error">${e(err)}</p>` : ''}
<form method="post"><label for="n">Nombre</label><input id="n" name="nombre" required value="${e(b.nombre)}">
<label for="c">Correo electrónico</label><input id="c" name="correo" type="email" required value="${e(b.correo)}">
<label for="p">Contraseña (mínimo 8 caracteres)</label><input id="p" name="password" type="password" required>
<p><button class="btn">Crear cuenta</button></p></form></section>`);
}
app.post('/registro', ah(async (req, res) => {
  const b = req.body; const n = (b.nombre || '').trim(); const c = (b.correo || '').trim().toLowerCase(); const p = b.password || '';
  if (!n || !/^\S+@\S+\.\S+$/.test(c)) return formRegistro(req, res, 'Escribe tu nombre y un correo válido.', b);
  if (p.length < 8) return formRegistro(req, res, 'La contraseña debe tener al menos 8 caracteres.', b);
  if (await col('usuarios').findOne({ correo: c })) return formRegistro(req, res, 'Ese correo ya tiene una cuenta. Inicia sesión.', b);
  // La primera cuenta que se crea queda como administradora.
  const rol = (await col('usuarios').countDocuments()) === 0 ? 'admin' : 'usuario';
  await col('usuarios').insertOne({ nombre: n, correo: c, password_hash: await bcrypt.hash(p, 10), rol, favoritos: [], creado: new Date() });
  flash(req, rol === 'admin' ? 'Cuenta creada. Eres la administradora. Inicia sesión.' : 'Cuenta creada. Ya puedes iniciar sesión.');
  res.redirect('/login');
}));

function formLogin(req, res, err = '') {
  page(req, res, 'Iniciar sesión', `<section class="panel estrecho"><h2>Iniciar sesión</h2>${err ? `<p class="error">${e(err)}</p>` : ''}
<form method="post"><label for="c">Correo electrónico</label><input id="c" name="correo" type="email" required>
<label for="p">Contraseña</label><input id="p" name="password" type="password" required>
<p><button class="btn">Entrar</button> <a href="/registro">Crear cuenta</a></p></form></section>`);
}
app.get('/login', (req, res) => formLogin(req, res));
app.post('/login', ah(async (req, res) => {
  const u = await col('usuarios').findOne({ correo: (req.body.correo || '').trim().toLowerCase() });
  if (!u || !(await bcrypt.compare(req.body.password || '', u.password_hash))) return formLogin(req, res, 'Correo o contraseña incorrectos.');
  req.session.regenerate((err) => {
    if (err) throw err;
    req.session.user = { id: u._id.toString(), nombre: u.nombre, correo: u.correo, rol: u.rol };
    const next = req.query.next || '';
    res.redirect(/^\/[a-z0-9\-\/]*$/i.test(next) ? next : '/');
  });
}));
app.get('/logout', (req, res) => req.session.destroy(() => res.redirect('/')));

// ---------- administración ----------
app.get('/admin', requiereAdmin, ah(async (req, res) => {
  const pend = await col('animales').find({ estado: 'pendiente' }).sort({ creado: 1 }).toArray();
  const sol = await col('solicitudes').find().sort({ creado: -1 }).toArray();
  const pub = await col('animales').find({ estado: 'aprobado' }).sort({ creado: -1 }).toArray();
  page(req, res, 'Administración', `
<h2>Panel de administración</h2>

<p>
  <a class="btn" href="/admin/animales">
    🐾 Administrar animales (CRUD)
  </a>
</p>

<section class="two">
<div class="panel"><h3>Publicaciones por revisar (${pend.length})</h3>${pend.map((p) => `<div class="cm"><strong>${e(p.nombre)}</strong> <span class="tag">${e(p.condicion)}</span><br>📍 ${e(p.ubicacion)}<br>${e(p.descripcion)}<br><span class="muted">Enviado por ${e(p.por)}</span>
<form method="post" action="/admin" style="margin-top:6px"><input type="hidden" name="id" value="${p._id}"><button class="btn sm" name="accion" value="aprobar">Aprobar</button> <button class="btn alt sm" name="accion" value="rechazar">Rechazar</button></form></div>`).join('') || '<p class="muted">No hay reportes pendientes.</p>'}</div>
<div class="panel"><h3>Solicitudes de adopción (${sol.length})</h3>${sol.map((s) => `<div class="cm"><strong>${e(s.animal_nombre)}</strong> · ${e(s.persona)} (${e(s.correo)}, ${e(s.telefono)})<br><span class="muted">${e(s.vivienda)}: ${e(s.motivo)}</span>
<form method="post" action="/admin" style="margin-top:6px"><input type="hidden" name="accion" value="solicitud"><input type="hidden" name="id" value="${s._id}">
<select name="estado" aria-label="Estado de la solicitud" onchange="this.form.submit()" style="width:auto">${['en proceso', 'aprobada', 'rechazada'].map((o) => `<option${o === s.estado ? ' selected' : ''}>${o}</option>`).join('')}</select></form></div>`).join('') || '<p class="muted">Aún no hay solicitudes.</p>'}</div></section>
<div class="panel"><h3>Publicaciones activas</h3>${pub.map((a) => `<div class="cm"><strong>${e(a.nombre)}</strong>
<form method="post" action="/admin" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px"><input type="hidden" name="id" value="${a._id}">
<input name="texto" placeholder="Nueva actualización" aria-label="Nueva actualización para ${e(a.nombre)}" style="flex:1;min-width:180px">
<button class="btn sm" name="accion" value="actualizacion">Publicar</button><button class="btn alt sm" name="accion" value="adoptado">Marcar como adoptado</button></form></div>`).join('') || '<p class="muted">No hay publicaciones activas.</p>'}</div>`);
}));
app.post('/admin', requiereAdmin, ah(async (req, res) => {
  const { accion, estado, texto } = req.body; const id = oid(req.body.id);
  if (id) {
    if (accion === 'aprobar' || accion === 'rechazar') { await col('animales').updateOne({ _id: id }, { $set: { estado: accion === 'aprobar' ? 'aprobado' : 'rechazado' } }); flash(req, 'Publicación actualizada.'); }
    else if (accion === 'solicitud' && ['en proceso', 'aprobada', 'rechazada'].includes(estado)) { await col('solicitudes').updateOne({ _id: id }, { $set: { estado } }); flash(req, 'Estado de la solicitud actualizado.'); }
    else if (accion === 'adoptado') { await col('animales').updateOne({ _id: id }, { $set: { estado: 'adoptado' } }); flash(req, 'Marcado como adoptado. Ya aparece en Historias.'); }
    else if (accion === 'actualizacion' && (texto || '').trim()) { await col('animales').updateOne({ _id: id }, { $push: { actualizaciones: { texto: texto.trim(), creado: new Date() } } }); flash(req, 'Actualización publicada.'); }
  }
  res.redirect('/admin');
}));


// ==========================================
// CRUD DE ANIMALES - HUELLITAS
// Acceso exclusivo para administradores
// ==========================================

const ESTADOS_ANIMAL = [
  'pendiente',
  'aprobado',
  'rechazado',
  'adoptado'
];

// Eliminar fotografía del servidor
function limpiarFoto(nombre) {
  if (!nombre) return;

  const archivo = path.join(UPLOADS, path.basename(nombre));

  if (fs.existsSync(archivo)) {
    fs.unlink(archivo, () => {});
  }
}

// Validar información del animal
function validarAnimal(body) {
  const datos = {
    nombre: (body.nombre || '').trim(),
    especie: body.especie,
    sexo: body.sexo,
    edad: (body.edad || '').trim(),
    tamano: body.tamano,
    situacion: body.situacion,
    condicion: (body.condicion || '').trim(),
    ubicacion: (body.ubicacion || '').trim(),
    descripcion: (body.descripcion || '').trim(),
    estado: body.estado
  };

  if (
    !datos.nombre ||
    !datos.edad ||
    !datos.ubicacion ||
    !datos.descripcion ||
    !['perro', 'gato'].includes(datos.especie) ||
    !['Hembra', 'Macho', 'Por confirmar'].includes(datos.sexo) ||
    !['Pequeño', 'Mediano', 'Grande', 'Por confirmar'].includes(datos.tamano) ||
    !['adopcion', 'ayuda'].includes(datos.situacion) ||
    !ESTADOS_ANIMAL.includes(datos.estado)
  ) {
    return { error: 'Completa correctamente todos los campos obligatorios.' };
  }

  if (
    datos.nombre.length > 80 ||
    datos.edad.length > 40 ||
    datos.ubicacion.length > 160 ||
    datos.descripcion.length > 2000 ||
    datos.condicion.length > 120
  ) {
    return { error: 'Uno o más campos superan la longitud permitida.' };
  }

  return { datos };
}

// Formulario para registrar y editar animales
function formularioAnimal(req, res, animal = {}, error = '') {

  const editando = Boolean(animal._id);

  const opciones = (lista, actual) =>
    lista.map(([valor, texto]) =>
      `<option value="${e(valor)}" ${valor === actual ? 'selected' : ''}>${e(texto)}</option>`
    ).join('');

  const campo = (id, etiqueta, nombre, valor, obligatorio = true) =>
    `<label for="${id}">${etiqueta}${obligatorio ? ' *' : ''}</label>
    <input id="${id}" name="${nombre}" value="${e(valor || '')}"
    ${obligatorio ? 'required' : ''}>`;

  page(req, res, editando ? 'Editar animal' : 'Registrar animal', `

    <div class="panel" style="max-width:760px;margin:24px auto">

      <h2>${editando ? 'Editar información del animal' : 'Registrar un animal'}</h2>

      <p class="muted">Los campos marcados con * son obligatorios.</p>

      ${error ? `<p class="error">${e(error)}</p>` : ''}

      <form method="post" enctype="multipart/form-data"
      action="${editando ? `/admin/animales/${animal._id}/editar` : '/admin/animales/nuevo'}">

        ${campo('nombre', 'Nombre', 'nombre', animal.nombre)}

        <label for="especie">Especie *</label>
        <select id="especie" name="especie" required>
          ${opciones([['perro','Perro'],['gato','Gato']], animal.especie || 'perro')}
        </select>

        <label for="sexo">Sexo *</label>
        <select id="sexo" name="sexo" required>
          ${opciones([
            ['Por confirmar','Por confirmar'],
            ['Hembra','Hembra'],
            ['Macho','Macho']
          ], animal.sexo || 'Por confirmar')}
        </select>

        ${campo('edad', 'Edad aproximada', 'edad', animal.edad || 'Por confirmar')}

        <label for="tamano">Tamaño *</label>
        <select id="tamano" name="tamano" required>
          ${opciones([
            ['Por confirmar','Por confirmar'],
            ['Pequeño','Pequeño'],
            ['Mediano','Mediano'],
            ['Grande','Grande']
          ], animal.tamano || 'Por confirmar')}
        </select>

        <label for="situacion">Situación *</label>
        <select id="situacion" name="situacion" required>
          ${opciones([
            ['adopcion','En adopción'],
            ['ayuda','Necesita ayuda']
          ], animal.situacion || 'adopcion')}
        </select>

        ${campo('condicion', 'Condición o motivo', 'condicion', animal.condicion, false)}

        ${campo('ubicacion', 'Ubicación aproximada', 'ubicacion', animal.ubicacion)}

        <label for="descripcion">Descripción *</label>
        <textarea id="descripcion" name="descripcion"
        rows="4" maxlength="2000" required>${e(animal.descripcion || '')}</textarea>

        <label for="estado">Estado de publicación *</label>
        <select id="estado" name="estado" required>
          ${opciones(
            ESTADOS_ANIMAL.map(x => [x, x.charAt(0).toUpperCase() + x.slice(1)]),
            animal.estado || 'pendiente'
          )}
        </select>

        ${animal.foto ? `
          <p>Fotografía actual:</p>
          <img class="foto" src="/uploads/${e(animal.foto)}"
          alt="Fotografía de ${e(animal.nombre)}"
          style="max-width:220px;max-height:180px;object-fit:cover">
        ` : ''}

        <label for="foto">Fotografía (JPG, PNG o WEBP, máximo 3 MB)</label>
        <input id="foto" type="file" name="foto"
        accept="image/jpeg,image/png,image/webp">

        <p>
          <button class="btn">
            ${editando ? 'Guardar cambios' : 'Registrar animal'}
          </button>

          <a class="btn alt" href="/admin/animales">Cancelar</a>
        </p>

      </form>
    </div>
  `);
}


// ==========================================
// READ: CONSULTAR ANIMALES
// ==========================================

app.get('/admin/animales', requiereAdmin, ah(async (req, res) => {

  const filtro = ESTADOS_ANIMAL.includes(req.query.estado)
    ? { estado: req.query.estado }
    : {};

  const animales = await col('animales')
    .find(filtro)
    .sort({ creado: -1 })
    .toArray();

  const filas = animales.map(a => `

    <div class="cm" style="display:grid;grid-template-columns:90px 1fr;gap:14px;align-items:center">

      ${a.foto
        ? `<img src="/uploads/${e(a.foto)}"
        style="width:90px;height:76px;object-fit:cover;border-radius:10px"
        alt="${e(a.nombre)}">`
        : `<div class="pic" style="width:90px;height:76px">
          ${a.especie === 'gato' ? '🐱' : '🐶'}
        </div>`
      }

      <div>

        <strong>${e(a.nombre)}</strong>
        <span class="tag">${e(a.estado)}</span>

        <br>
        <span class="muted">
          ${e(a.especie)} · ${e(a.sexo)} · ${e(a.edad)} · ${e(a.tamano)}
        </span>

        <br>
        <span class="muted">${e(a.ubicacion || 'Sin ubicación')}</span>

        <div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:8px">

          <a class="btn sm" href="/admin/animales/${a._id}/editar">
            Editar
          </a>

          <form method="post"
          action="/admin/animales/${a._id}/eliminar"
          onsubmit="return confirm('¿Seguro que deseas eliminar este animal?')">

            <button class="btn alt sm" type="submit">
              Eliminar
            </button>

          </form>

          ${['aprobado','adoptado'].includes(a.estado)
            ? `<a class="btn alt sm" href="/animal/${a._id}">Ver publicación</a>`
            : ''
          }

        </div>

      </div>

    </div>

  `).join('');

  page(req, res, 'CRUD de animales', `

    <h2>Administración de animales</h2>

    <p class="muted">
      Registra, consulta, modifica y elimina animales de Huellitas.
    </p>

    <p>
      <a class="btn" href="/admin/animales/nuevo">
        + Registrar animal
      </a>

      <a class="btn alt" href="/admin">
        Volver al panel
      </a>
    </p>

    <div class="chips">

      ${[['','Todos'], ...ESTADOS_ANIMAL.map(x => [x, x.charAt(0).toUpperCase() + x.slice(1)])]
        .map(([valor, texto]) => `
          <a class="${(req.query.estado || '') === valor ? 'on' : ''}"
          href="/admin/animales${valor ? '?estado=' + encodeURIComponent(valor) : ''}">
            ${texto}
          </a>
        `).join('')
      }

    </div>

    <div class="panel">

      <h3>Registros (${animales.length})</h3>

      ${filas || '<p class="muted">No hay animales registrados.</p>'}

    </div>

  `);

}));


// ==========================================
// CREATE: REGISTRAR ANIMAL
// ==========================================

app.get('/admin/animales/nuevo', requiereAdmin, (req, res) => {
  formularioAnimal(req, res);
});

app.post('/admin/animales/nuevo', requiereAdmin,

  (req, res, next) => {
    upload.single('foto')(req, res, err => {
      if (err) {
        return formularioAnimal(req, res, {}, 'La fotografía debe ser JPG, PNG o WEBP y pesar máximo 3 MB.');
      }
      next();
    });
  },

  ah(async (req, res) => {

    const validacion = validarAnimal(req.body);

    if (validacion.error) {
      if (req.file) limpiarFoto(req.file.filename);
      return formularioAnimal(req, res, req.body, validacion.error);
    }

    const u = req.session.user;

    await col('animales').insertOne({

      ...validacion.datos,

      usuario_id: new ObjectId(u.id),
      por: u.nombre,

      foto: req.file ? req.file.filename : null,

      creado: new Date(),

      actualizaciones: [],
      comentarios: [],
      ayudantes: []

    });

    flash(req, 'Animal registrado correctamente.');

    res.redirect('/admin/animales');

  })

);


// ==========================================
// UPDATE: EDITAR ANIMAL
// ==========================================

app.get('/admin/animales/:id/editar', requiereAdmin, ah(async (req, res) => {

  const id = oid(req.params.id);

  const animal = id
    ? await col('animales').findOne({ _id: id })
    : null;

  if (!animal) {
    return page(req, res, 'No encontrado',
      '<p>El animal no existe. <a href="/admin/animales">Volver</a></p>', 404);
  }

  formularioAnimal(req, res, animal);

}));

app.post('/admin/animales/:id/editar', requiereAdmin,

  (req, res, next) => {
    upload.single('foto')(req, res, err => {
      if (err) {
        req.uploadError = true;
      }
      next();
    });
  },

  ah(async (req, res) => {

    const id = oid(req.params.id);

    const animal = id
      ? await col('animales').findOne({ _id: id })
      : null;

    if (!animal) {
      if (req.file) limpiarFoto(req.file.filename);

      return page(req, res, 'No encontrado',
        '<p>El animal no existe. <a href="/admin/animales">Volver</a></p>', 404);
    }

    if (req.uploadError) {
      return formularioAnimal(req, res, animal,
        'La fotografía debe ser JPG, PNG o WEBP y pesar máximo 3 MB.');
    }

    const validacion = validarAnimal(req.body);

    if (validacion.error) {
      if (req.file) limpiarFoto(req.file.filename);

      return formularioAnimal(req, res,
        { ...animal, ...req.body }, validacion.error);
    }

    const cambios = {
      ...validacion.datos,
      actualizado: new Date()
    };

    if (req.file) {
      cambios.foto = req.file.filename;
    }

    await col('animales').updateOne(
      { _id: id },
      { $set: cambios }
    );

    if (req.file && animal.foto) {
      limpiarFoto(animal.foto);
    }

    flash(req, 'Información del animal actualizada.');

    res.redirect('/admin/animales');

  })

);


// ==========================================
// DELETE: ELIMINAR ANIMAL
// ==========================================

app.post('/admin/animales/:id/eliminar', requiereAdmin, ah(async (req, res) => {

  const id = oid(req.params.id);

  if (!id) {
    return res.status(400).send('Identificador inválido.');
  }

  const animal = await col('animales').findOne({ _id: id });

  if (!animal) {
    flash(req, 'El animal ya no existe.');
    return res.redirect('/admin/animales');
  }

  await col('animales').deleteOne({ _id: id });

  // Quitar el animal de los favoritos de los usuarios.
  await col('usuarios').updateMany(
    { favoritos: id },
    { $pull: { favoritos: id } }
  );

  if (animal.foto) {
    limpiarFoto(animal.foto);
  }

  flash(req, 'Registro eliminado correctamente.');

  res.redirect('/admin/animales');

}));


// ---------- errores e inicio ----------
app.use((err, req, res, next) => {
  console.error(err);
  page(req, res, 'Error', '<p class="error">Ocurrió un error. Revisa la ventana de la terminal para ver el detalle.</p>', 500);
});

MongoClient.connect(URI)
  .then(async (cliente) => {
    db = cliente.db(NOMBRE_BD);
    await col('usuarios').createIndex({ correo: 1 }, { unique: true });
    app.listen(PUERTO, () => console.log(`✔ Conectado a MongoDB. Abre http://localhost:${PUERTO}`));
  })
  .catch((err) => { console.error('✘ No se pudo conectar a MongoDB:', err.message); process.exit(1); });
