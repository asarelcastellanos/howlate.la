// Vite's license list names the packages whose files it bundles. Two kinds of code reach the
// site another way, and their licenses ask for a notice all the same:
// - maplibre-gl is published as two files that are already bundled. Their source maps name the
//   libraries compiled into them, and npm installs each one along with maplibre-gl.
// - Vite puts a loader of its own into the site's scripts.
import { readdirSync, readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

const installed = (name:string)=>new URL(`../node_modules/${name}/`,import.meta.url);
const read = (name:string, file:string)=>readFileSync(new URL(file,installed(name)),'utf8');

function compiledIntoMapLibre() {
  const names = new Set<string>();
  for (const map of ['maplibre-gl.mjs.map','maplibre-gl-worker.mjs.map']) {
    for (const source of JSON.parse(read('maplibre-gl','dist/'+map)).sources as string[]) {
      const path = source.split('node_modules/').slice(1).at(-1)?.split('/');
      if (path) names.add(path.slice(0,path[0].startsWith('@') ? 2 : 1).join('/'));
    }
  }
  if (!names.size) throw new Error("maplibre-gl's source maps name no libraries");
  return [...names].sort();
}

function notice(name:string) {
  const file = readdirSync(installed(name)).find(file=>/^(licen[sc]e|copying)/i.test(file));
  if (file) return read(name,file).trim();
  // A package with no license file states its license under a heading in its README.
  const section = read(name,'README.md').split(/^#+ /m).find(section=>/^licen[sc]e/i.test(section));
  const text = section?.split('\n').slice(1).join('\n').trim();
  if (!text) throw new Error(`No license notice found for ${name}`);
  return text;
}

function entry(name:string, text = notice(name), versioned = false) {
  const {version,license} = JSON.parse(read(name,'package.json'));
  return `\n## ${name}${versioned ? ' - '+version : ''} (${license.replace(/^\((.*)\)$/,'$1')})\n\n${text}\n`;
}

export function licenses(fileName:string):Plugin {
  return {
    name: 'licenses',
    config: ()=>({build:{license:{fileName}}}),
    generateBundle: {order:'post', handler(_options,bundle) {
      // The server build writes a list too, and it is not published.
      if (this.environment.name!=='client') return;
      const list = bundle[fileName];
      if (list?.type!=='asset' || typeof list.source!=='string') throw new Error(`The build wrote no ${fileName}`);
      // Vite's LICENSE.md goes on to the licenses of what Vite itself bundles, none of it in the site.
      const [vite,bundled] = read('vite','LICENSE.md').split('\n# Licenses of bundled dependencies');
      if (bundled===undefined) throw new Error("Vite's LICENSE.md no longer separates its own license");
      list.source += [
        '\n# Compiled into maplibre-gl\n',
        '\nmaplibre-gl is published already bundled, with these libraries compiled into it.',
        '\nEach license is the one in the copy installed beside maplibre-gl.\n',
        ...compiledIntoMapLibre().map(name=>entry(name)),
        '\n# Added by the build\n',
        "\nVite puts a loader of its own into the site's scripts.\n",
        entry('vite',vite.replace(/^# .*\n/,'').trim(),true),
      ].join('');
    }},
  };
}
