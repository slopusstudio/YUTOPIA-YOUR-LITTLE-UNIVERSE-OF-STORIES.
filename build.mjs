import {copyFile, mkdir} from 'node:fs/promises';

// Package only site resources. Never include files someone puts beside the project.
const files = [
  'drive.js',
  'jackets.js',
  'assets/bunny.svg',
  'index.html', 'library.css', 'shelf.css', 'library.js', 'reader.js', 'shelf.js',
  'assets/zip.min.js', 'assets/zip-LICENSE.txt',
  'assets/rooftops.webp', 'assets/night.webp',
  'assets/caveat-hand.woff2', 'assets/caveat-LICENSE.txt',
  'assets/dm-sans.woff2', 'assets/dm-sans-LICENSE.txt',
  'assets/dm-serif.woff2', 'assets/dm-serif-italic.woff2', 'assets/dm-serif-display-LICENSE.txt'
];
const source = path => new URL(path, import.meta.url);
const output = path => source('dist/' + path);
await mkdir(output('assets'), {recursive:true});
await Promise.all(files.map(file=>copyFile(source(file),output(file))));
console.log('YUTOPIA is ready in dist/');
