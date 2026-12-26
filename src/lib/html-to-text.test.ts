import { expect, test } from 'bun:test'

import { decodeEntities, htmlToText } from './html-to-text'

const convert = (html: string) => htmlToText(html, 'https://docs.example.com/guide/').text

test('keeps structure and links, and leaves out what is not content', () => {
  const { title, text } = htmlToText(`<!doctype html><html><head><title> The  Guide &amp; more </title><style>.a{}</style></head><body>
    <nav><a href="/">Home</a></nav>
    <h1 id="x"><a href="#x">#</a> Getting <em>started</em></h1>
    <p>Install   it from <a href="../download">the
      download page</a>, then run <code>tool --init</code>.</p>
    <ul><li><p>One</p></li><li>Two<ul><li>Nested</li></ul></li></ul>
    <ol><li>First</li><li>Second</li></ol>
    <pre><code>const a = 1

  if (a &lt; 2) {}
</code></pre>
    <table><tr><th>Name</th><th>Size</th></tr><tr><td>a</td><td><p>1 MB</p></td></tr></table>
    <img src="x.png" alt="A chart"><img src="y.png">
    <script>alert(1)</script><svg><text>icon</text></svg>
  </body></html>`, 'https://docs.example.com/guide/')
  expect(title).toBe('The Guide & more')
  expect(text).toBe(`# Getting started

Install it from [the download page](https://docs.example.com/download), then run \`tool --init\`.

- One
- Two
  - Nested

1. First
2. Second

\`\`\`
const a = 1

  if (a < 2) {}
\`\`\`

Name | Size
a | 1 MB

[image: A chart]`)
})

test('prefers the main part when it has content', () => {
  const content = 'Real content. '.repeat(20).trim()
  expect(convert(`<div>Sidebar</div><main><p>${content}</p></main><footer>Imprint</footer>`)).toBe(content)
  expect(convert(`<div role="main"><p>${content}</p></div><p>Other</p>`)).toBe(content)
  expect(convert(`<div>All of it</div><main></main>`)).toBe('All of it')
})

test('survives broken markup', () => {
  expect(convert('<p>One<p>Two<br>Three<li>Four</ul></div><b>Five')).toBe('One\n\nTwo\nThree\n- FourFive')
  expect(convert('<a href="javascript:alert(1)">Click</a> <a href="http://[bad">Bad</a>')).toBe('Click Bad')
  expect(convert('')).toBe('')
})

test('decodes entities', () => {
  expect(decodeEntities('&lt;b&gt; &amp;amp; &#39;&#x1F600;&eacute;&Uuml;&ccedil; &unknown; &copy &#0;')).toBe("<b> &amp; '😀éÜç &unknown; &copy &#0;")
})
