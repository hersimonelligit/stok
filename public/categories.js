// Categorías y palabras clave (sin tildes, en minúscula).
// La categorización toma la palabra clave que aparece PRIMERO en el nombre
// (en español el sustantivo principal va al inicio: "leche de almendras" → Lácteos),
// y a igual posición gana la más larga ("papas fritas" → Snacks, no Verduras).
const CATEGORIES = [
  { id: 'frutas', name: 'Frutas y verduras', icon: '🥬', hue: 135, kw: [
    'manzana','pera','platano','banana','naranja','mandarina','limon','lima','uva','fresa','frutilla','sandia','melon',
    'pina','anana','mango','kiwi','cereza','durazno','melocoton','ciruela','arandano','frambuesa','aguacate','palta',
    'tomate','lechuga','cebolla','ajo','papa','patata','zanahoria','pepino','pimiento','morron','calabacin','zapallo',
    'zapallito','berenjena','brocoli','coliflor','espinaca','acelga','repollo','col','apio','champinon','hongo','seta',
    'puerro','choclo','remolacha','rucula','perejil','cilantro','albahaca','batata','boniato','verdura','fruta','calabaza','jengibre'] },
  { id: 'lacteos', name: 'Lácteos y huevos', icon: '🥛', hue: 205, kw: [
    'leche','yogur','yogurt','queso','mantequilla','manteca','nata','crema','huevo','kefir','requeson','ricota','ricotta',
    'mozzarella','muzzarella','margarina','dulce de leche','postre lacteo','flan'] },
  { id: 'carnes', name: 'Carnes y pescados', icon: '🥩', hue: 355, kw: [
    'pollo','carne','ternera','res','cerdo','cordero','jamon','chorizo','salchicha','bacon','panceta','tocino','pavo',
    'pescado','atun','salmon','merluza','gamba','camaron','langostino','mejillon','calamar','pulpo','bife','milanesa',
    'hamburguesa','carne molida','carne picada','chuleta','lomo','costilla','salami','mortadela','fiambre','pechuga','muslo','sardina','bacalao'] },
  { id: 'panaderia', name: 'Panadería', icon: '🥖', hue: 32, kw: [
    'pan','baguette','tostada','croissant','medialuna','magdalena','bollo','factura','tortilla de trigo','pan de molde','pan rallado','brioche','rosca'] },
  { id: 'despensa', name: 'Despensa', icon: '🥫', hue: 45, kw: [
    'arroz','pasta','fideo','espagueti','spaghetti','macarron','harina','azucar','aceite','lenteja','garbanzo','frijol',
    'poroto','alubia','judia','avena','cereal','legumbre','lata','conserva','pure','polenta','quinoa','cafe','te',
    'infusion','yerba','cacao','mermelada','miel','salsa de tomate','tomate triturado','tomate frito','caldo','levadura','maicena','granola','noqui','gnocchi','ravioli','tallarin','lasana seca','cuscus'] },
  { id: 'bebidas', name: 'Bebidas', icon: '🧃', hue: 185, kw: [
    'agua','refresco','gaseosa','soda','coca','cola','jugo','zumo','cerveza','vino','sidra','whisky','ron','vodka',
    'ginebra','gin','fernet','bebida','energetica','isotonica','tonica','limonada','leche de avena','leche de almendra'] },
  { id: 'congelados', name: 'Congelados', icon: '🧊', hue: 220, kw: [
    'helado','congelado','hielo','pizza','nugget','croqueta','verdura congelada','empanada','lasana','varitas de pescado'] },
  { id: 'snacks', name: 'Snacks y dulces', icon: '🍫', hue: 300, kw: [
    'galleta','galletita','chocolate','caramelo','chicle','patatas fritas','papas fritas','snack','chips','palomita',
    'pipas','frutos secos','almendra','nuez','nueces','mani','cacahuete','golosina','barrita','alfajor','turron','gominola',
    'bizcocho','doritos','pringles','cookies','bombon'] },
  { id: 'condimentos', name: 'Condimentos y salsas', icon: '🧂', hue: 15, kw: [
    'sal','pimienta','oregano','comino','pimenton','curry','mostaza','ketchup','mayonesa','especia','canela','laurel',
    'salsa','soja','vinagre','aderezo','tabasco','nuez moscada','ajo en polvo','provenzal'] },
  { id: 'limpieza', name: 'Limpieza', icon: '🧽', hue: 165, kw: [
    'detergente','lavavajillas','lejia','lavandina','cloro','suavizante','esponja','bayeta','trapo','fregasuelos',
    'limpiador','limpia','desinfectante','bolsa de basura','bolsas de basura','papel de cocina','rollo de cocina',
    'servilleta','lustramuebles','quitagrasa','jabon de ropa','jabon en polvo','insecticida','ambientador','film','papel aluminio'] },
  { id: 'higiene', name: 'Higiene personal', icon: '🧴', hue: 265, kw: [
    'champu','shampoo','acondicionador','gel','jabon','desodorante','pasta de dientes','pasta dental','dentifrico',
    'cepillo','papel higienico','toallita','compresa','tampon','afeitar','maquinilla','colonia','perfume','algodon',
    'hilo dental','enjuague','crema corporal','crema hidratante','crema de manos','protector solar','bastoncillo','hisopo','pañuelo','panuelo'] },
  { id: 'mascotas', name: 'Mascotas', icon: '🐾', hue: 25, kw: [
    'pienso','comida para perro','comida para gato','comida de perro','comida de gato','arena para gato','arena de gato',
    'perro','gato','mascota','croquetas para'] },
  { id: 'bebe', name: 'Bebé', icon: '🍼', hue: 330, kw: [
    'panal','papilla','toallitas de bebe','biberon','leche de formula','leche infantil','chupete','potito'] },
  { id: 'otros', name: 'Otros', icon: '📦', hue: 240, kw: [] },
];

const normalize = (s) =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ñ/g, 'n').replace(/\s+/g, ' ').trim();

// Pre-compila las expresiones: acepta singular y plurales simples (-s, -es).
const MATCHERS = CATEGORIES.flatMap((c) =>
  c.kw.map((k) => {
    const nk = normalize(k);
    const esc = nk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return { cat: c.id, len: nk.length, re: new RegExp(`(^|[^a-z])${esc}(s|es)?(?![a-z])`) };
  })
);

function categorize(name) {
  const n = normalize(name);
  if (!n) return null;
  let best = null;
  for (const m of MATCHERS) {
    const r = m.re.exec(n);
    if (!r) continue;
    const idx = r.index + r[1].length;
    if (!best || idx < best.idx || (idx === best.idx && m.len > best.len)) best = { idx, len: m.len, cat: m.cat };
  }
  return best ? best.cat : 'otros';
}

const catById = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

// Permite que el bot de WhatsApp (Node.js) use exactamente el mismo categorizador.
if (typeof module !== 'undefined' && module.exports) module.exports = { CATEGORIES, categorize, normalize, catById };
