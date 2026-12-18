// Copies the shared screens into the Android app's web folder (android-app/www).
// renderer/* goes to www/, shared/* to www/shared/, and index.html's "../shared/" links are pointed there.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const www = path.join(root, 'android-app', 'www');
fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(path.join(www, 'shared'), { recursive: true });
for (const f of fs.readdirSync(path.join(root, 'renderer'))) {
  const from = path.join(root, 'renderer', f);
  if (fs.statSync(from).isDirectory()) {
    fs.cpSync(from, path.join(www, f), { recursive: true });   // vendor/ (MilkDrop preview), jaguar/ (Jaguar CD loops)
    continue;
  }
  let data = fs.readFileSync(path.join(root, 'renderer', f));
  if (f === 'index.html') data = data.toString('utf8').replace(/\.\.\/shared\//g, 'shared/');
  fs.writeFileSync(path.join(www, f), data);
}
for (const f of fs.readdirSync(path.join(root, 'shared'))) fs.copyFileSync(path.join(root, 'shared', f), path.join(www, 'shared', f));
fs.copyFileSync(path.join(root, 'build', 'icon.png'), path.join(www, 'icon.png'));
console.log('android-app/www is ready');
