/*!
 * @markmap/render 1.1.2
 * 
 * MIT License
 * 
 * Copyright (c) 2020 Gerald
 * 
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * 
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 * 
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 * 
 * @markmap/core 1.1.2
 * 
 * MIT License
 * 
 * Copyright (c) 2020 Gerald
 * 
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * 
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 * 
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 * 
 * d3-flextree 2.1.2
 * 
 * DO WHAT THE FUCK YOU WANT TO PUBLIC LICENSE
 *                     Version 2, December 2004
 * 
 *  Copyright (C) 2004 Sam Hocevar <sam@hocevar.net>
 * 
 *  Everyone is permitted to copy and distribute verbatim or modified
 *  copies of this license document, and changing it is allowed as long
 *  as the name is changed.
 * 
 *             DO WHAT THE FUCK YOU WANT TO PUBLIC LICENSE
 *    TERMS AND CONDITIONS FOR COPYING, DISTRIBUTION AND MODIFICATION
 * 
 *   0. You just DO WHAT THE FUCK YOU WANT TO.
 * 
 * d3-hierarchy 1.1.9
 * 
 * Copyright 2010-2016 Mike Bostock
 * All rights reserved.
 * 
 * Redistribution and use in source and binary forms, with or without modification,
 * are permitted provided that the following conditions are met:
 * 
 * * Redistributions of source code must retain the above copyright notice, this
 *   list of conditions and the following disclaimer.
 * 
 * * Redistributions in binary form must reproduce the above copyright notice,
 *   this list of conditions and the following disclaimer in the documentation
 *   and/or other materials provided with the distribution.
 * 
 * * Neither the name of the author nor the names of contributors may be used to
 *   endorse or promote products derived from this software without specific prior
 *   written permission.
 * 
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
 * ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
 * ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
 * SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
// node_modules/@markmap/core/dist/index.js
function scaleAround(k, cx, cy) {
  return [
    k,
    0,
    0,
    k,
    cx * (1 - k),
    cy * (1 - k)
  ];
}
function unionRects(rects) {
  let [x0, y0, x1, y1] = [
    Infinity,
    Infinity,
    -Infinity,
    -Infinity
  ];
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.width);
    y1 = Math.max(y1, r.y + r.height);
  }
  if (x0 > x1) return {
    x: 0,
    y: 0,
    width: 0,
    height: 0
  };
  return {
    x: x0,
    y: y0,
    width: x1 - x0,
    height: y1 - y0
  };
}
function hashString(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).padStart(7, "0");
}
function isSafeCSSValue(value) {
  return value.length > 0 && value.length <= 100 && !/[;{}<>\\'"]|\/\*/.test(value);
}
var validators = {
  number(min, integer = false) {
    return (value, key) => {
      if (typeof value !== "number" || !Number.isFinite(value)) return { warning: `\`${key}\` must be a number` };
      if (value < min || integer && !Number.isInteger(value)) return { warning: `\`${key}\` must be ${integer ? "an integer " : ""}>= ${min}` };
      return { value };
    };
  },
  /** A short non-empty string, such as a name to look up. */
  string() {
    return (value, key) => typeof value === "string" && value.trim() && value.length <= 100 ? { value: value.trim() } : { warning: `\`${key}\` must be a non-empty string` };
  },
  oneOf(values) {
    return (value, key) => values.includes(value) ? { value } : { warning: `\`${key}\` must be one of ${values.map((v) => `\`${v}\``).join(", ")}` };
  },
  boolean() {
    return (value, key) => typeof value === "boolean" ? { value } : { warning: `\`${key}\` must be true or false` };
  },
  /** One CSS color or a list of them; always normalized to a list. Unsafe values are dropped. */
  colors() {
    return (value, key) => {
      const colors = typeof value === "string" ? [value] : value;
      if (!Array.isArray(colors) || !colors.length) return { warning: `\`${key}\` must be a color or a list of colors` };
      const safe = colors.filter((c) => typeof c === "string" && isSafeCSSValue(c.trim())).map((c) => c.trim());
      return {
        value: safe.length ? safe : void 0,
        warning: safe.length < colors.length ? `\`${key}\` has invalid colors, which were ignored` : void 0
      };
    };
  }
};
var CORE_SCHEMA = {
  foldLevel: validators.number(0, true),
  wrapWidth: validators.number(0),
  levelGap: validators.number(0),
  siblingGap: validators.number(0),
  zoom: validators.boolean(),
  pan: validators.boolean(),
  fitPadding: validators.number(0),
  fitMaxScale: validators.number(0.01),
  minScale: validators.number(1e-3),
  maxScale: validators.number(0.01),
  duration: validators.number(0),
  layout: validators.string(),
  theme: validators.string(),
  colorScheme: validators.oneOf([
    "light",
    "dark",
    "auto"
  ])
};

// node_modules/d3-hierarchy/src/hierarchy/count.js
function count(node) {
  var sum = 0, children = node.children, i = children && children.length;
  if (!i) sum = 1;
  else while (--i >= 0) sum += children[i].value;
  node.value = sum;
}
function count_default() {
  return this.eachAfter(count);
}

// node_modules/d3-hierarchy/src/hierarchy/each.js
function each_default(callback) {
  var node = this, current, next = [node], children, i, n;
  do {
    current = next.reverse(), next = [];
    while (node = current.pop()) {
      callback(node), children = node.children;
      if (children) for (i = 0, n = children.length; i < n; ++i) {
        next.push(children[i]);
      }
    }
  } while (next.length);
  return this;
}

// node_modules/d3-hierarchy/src/hierarchy/eachBefore.js
function eachBefore_default(callback) {
  var node = this, nodes = [node], children, i;
  while (node = nodes.pop()) {
    callback(node), children = node.children;
    if (children) for (i = children.length - 1; i >= 0; --i) {
      nodes.push(children[i]);
    }
  }
  return this;
}

// node_modules/d3-hierarchy/src/hierarchy/eachAfter.js
function eachAfter_default(callback) {
  var node = this, nodes = [node], next = [], children, i, n;
  while (node = nodes.pop()) {
    next.push(node), children = node.children;
    if (children) for (i = 0, n = children.length; i < n; ++i) {
      nodes.push(children[i]);
    }
  }
  while (node = next.pop()) {
    callback(node);
  }
  return this;
}

// node_modules/d3-hierarchy/src/hierarchy/sum.js
function sum_default(value) {
  return this.eachAfter(function(node) {
    var sum = +value(node.data) || 0, children = node.children, i = children && children.length;
    while (--i >= 0) sum += children[i].value;
    node.value = sum;
  });
}

// node_modules/d3-hierarchy/src/hierarchy/sort.js
function sort_default(compare) {
  return this.eachBefore(function(node) {
    if (node.children) {
      node.children.sort(compare);
    }
  });
}

// node_modules/d3-hierarchy/src/hierarchy/path.js
function path_default(end) {
  var start = this, ancestor = leastCommonAncestor(start, end), nodes = [start];
  while (start !== ancestor) {
    start = start.parent;
    nodes.push(start);
  }
  var k = nodes.length;
  while (end !== ancestor) {
    nodes.splice(k, 0, end);
    end = end.parent;
  }
  return nodes;
}
function leastCommonAncestor(a, b) {
  if (a === b) return a;
  var aNodes = a.ancestors(), bNodes = b.ancestors(), c = null;
  a = aNodes.pop();
  b = bNodes.pop();
  while (a === b) {
    c = a;
    a = aNodes.pop();
    b = bNodes.pop();
  }
  return c;
}

// node_modules/d3-hierarchy/src/hierarchy/ancestors.js
function ancestors_default() {
  var node = this, nodes = [node];
  while (node = node.parent) {
    nodes.push(node);
  }
  return nodes;
}

// node_modules/d3-hierarchy/src/hierarchy/descendants.js
function descendants_default() {
  var nodes = [];
  this.each(function(node) {
    nodes.push(node);
  });
  return nodes;
}

// node_modules/d3-hierarchy/src/hierarchy/leaves.js
function leaves_default() {
  var leaves = [];
  this.eachBefore(function(node) {
    if (!node.children) {
      leaves.push(node);
    }
  });
  return leaves;
}

// node_modules/d3-hierarchy/src/hierarchy/links.js
function links_default() {
  var root = this, links = [];
  root.each(function(node) {
    if (node !== root) {
      links.push({ source: node.parent, target: node });
    }
  });
  return links;
}

// node_modules/d3-hierarchy/src/hierarchy/index.js
function hierarchy(data, children) {
  var root = new Node(data), valued = +data.value && (root.value = data.value), node, nodes = [root], child, childs, i, n;
  if (children == null) children = defaultChildren;
  while (node = nodes.pop()) {
    if (valued) node.value = +node.data.value;
    if ((childs = children(node.data)) && (n = childs.length)) {
      node.children = new Array(n);
      for (i = n - 1; i >= 0; --i) {
        nodes.push(child = node.children[i] = new Node(childs[i]));
        child.parent = node;
        child.depth = node.depth + 1;
      }
    }
  }
  return root.eachBefore(computeHeight);
}
function node_copy() {
  return hierarchy(this).eachBefore(copyData);
}
function defaultChildren(d) {
  return d.children;
}
function copyData(node) {
  node.data = node.data.data;
}
function computeHeight(node) {
  var height = 0;
  do
    node.height = height;
  while ((node = node.parent) && node.height < ++height);
}
function Node(data) {
  this.data = data;
  this.depth = this.height = 0;
  this.parent = null;
}
Node.prototype = hierarchy.prototype = {
  constructor: Node,
  count: count_default,
  each: each_default,
  eachAfter: eachAfter_default,
  eachBefore: eachBefore_default,
  sum: sum_default,
  sort: sort_default,
  path: path_default,
  ancestors: ancestors_default,
  descendants: descendants_default,
  leaves: leaves_default,
  links: links_default,
  copy: node_copy
};

// node_modules/d3-flextree/package.json
var package_default = {
  name: "d3-flextree",
  version: "2.1.2",
  main: "build/d3-flextree.js",
  module: "index",
  "jsnext:main": "index",
  author: {
    name: "Chris Maloney",
    url: "http://chrismaloney.org"
  },
  description: "Flexible tree layout algorithm that allows for variable node sizes.",
  keywords: [
    "d3",
    "d3-module",
    "layout",
    "tree",
    "hierarchy",
    "d3-hierarchy",
    "plugin",
    "d3-plugin",
    "infovis",
    "visualization",
    "2d"
  ],
  homepage: "https://github.com/klortho/d3-flextree",
  license: "WTFPL",
  repository: {
    type: "git",
    url: "https://github.com/klortho/d3-flextree.git"
  },
  scripts: {
    clean: "rm -rf build demo test",
    "build:demo": "rollup -c --environment BUILD:demo",
    "build:dev": "rollup -c --environment BUILD:dev",
    "build:prod": "rollup -c --environment BUILD:prod",
    "build:test": "rollup -c --environment BUILD:test",
    build: "rollup -c",
    lint: "eslint index.js src",
    "test:main": "node test/bundle.js",
    "test:browser": "node test/browser-tests.js",
    test: "npm-run-all test:*",
    prepare: "npm-run-all clean build lint test"
  },
  dependencies: {
    "d3-hierarchy": "^1.1.5"
  },
  devDependencies: {
    "babel-plugin-external-helpers": "^6.22.0",
    "babel-preset-es2015-rollup": "^3.0.0",
    d3: "^4.13.0",
    "d3-selection-multi": "^1.0.1",
    eslint: "^4.19.1",
    jsdom: "^11.6.2",
    "npm-run-all": "^4.1.2",
    rollup: "^0.55.3",
    "rollup-plugin-babel": "^2.7.1",
    "rollup-plugin-commonjs": "^8.0.2",
    "rollup-plugin-copy": "^0.2.3",
    "rollup-plugin-json": "^2.3.0",
    "rollup-plugin-node-resolve": "^3.0.2",
    "rollup-plugin-uglify": "^3.0.0",
    "uglify-es": "^3.3.9"
  }
};

// node_modules/d3-flextree/src/flextree.js
var { version } = package_default;
var defaults = Object.freeze({
  children: (data) => data.children,
  nodeSize: (node) => node.data.size,
  spacing: 0
});
function flextree(options) {
  const opts = Object.assign({}, defaults, options);
  function accessor(name) {
    const opt = opts[name];
    return typeof opt === "function" ? opt : () => opt;
  }
  function layout(tree) {
    const wtree = wrap(getWrapper(), tree, (node) => node.children);
    wtree.update();
    return wtree.data;
  }
  function getFlexNode() {
    const nodeSize = accessor("nodeSize");
    const spacing = accessor("spacing");
    return class FlexNode extends hierarchy.prototype.constructor {
      constructor(data) {
        super(data);
      }
      copy() {
        const c = wrap(this.constructor, this, (node) => node.children);
        c.each((node) => node.data = node.data.data);
        return c;
      }
      get size() {
        return nodeSize(this);
      }
      spacing(oNode) {
        return spacing(this, oNode);
      }
      get nodes() {
        return this.descendants();
      }
      get xSize() {
        return this.size[0];
      }
      get ySize() {
        return this.size[1];
      }
      get top() {
        return this.y;
      }
      get bottom() {
        return this.y + this.ySize;
      }
      get left() {
        return this.x - this.xSize / 2;
      }
      get right() {
        return this.x + this.xSize / 2;
      }
      get root() {
        const ancs = this.ancestors();
        return ancs[ancs.length - 1];
      }
      get numChildren() {
        return this.hasChildren ? this.children.length : 0;
      }
      get hasChildren() {
        return !this.noChildren;
      }
      get noChildren() {
        return this.children === null;
      }
      get firstChild() {
        return this.hasChildren ? this.children[0] : null;
      }
      get lastChild() {
        return this.hasChildren ? this.children[this.numChildren - 1] : null;
      }
      get extents() {
        return (this.children || []).reduce(
          (acc, kid) => FlexNode.maxExtents(acc, kid.extents),
          this.nodeExtents
        );
      }
      get nodeExtents() {
        return {
          top: this.top,
          bottom: this.bottom,
          left: this.left,
          right: this.right
        };
      }
      static maxExtents(e0, e1) {
        return {
          top: Math.min(e0.top, e1.top),
          bottom: Math.max(e0.bottom, e1.bottom),
          left: Math.min(e0.left, e1.left),
          right: Math.max(e0.right, e1.right)
        };
      }
    };
  }
  function getWrapper() {
    const FlexNode = getFlexNode();
    const nodeSize = accessor("nodeSize");
    const spacing = accessor("spacing");
    return class extends FlexNode {
      constructor(data) {
        super(data);
        Object.assign(this, {
          x: 0,
          y: 0,
          relX: 0,
          prelim: 0,
          shift: 0,
          change: 0,
          lExt: this,
          lExtRelX: 0,
          lThr: null,
          rExt: this,
          rExtRelX: 0,
          rThr: null
        });
      }
      get size() {
        return nodeSize(this.data);
      }
      spacing(oNode) {
        return spacing(this.data, oNode.data);
      }
      get x() {
        return this.data.x;
      }
      set x(v) {
        this.data.x = v;
      }
      get y() {
        return this.data.y;
      }
      set y(v) {
        this.data.y = v;
      }
      update() {
        layoutChildren(this);
        resolveX(this);
        return this;
      }
    };
  }
  function wrap(FlexClass, treeData, children) {
    const _wrap = (data, parent) => {
      const node = new FlexClass(data);
      Object.assign(node, {
        parent,
        depth: parent === null ? 0 : parent.depth + 1,
        height: 0,
        length: 1
      });
      const kidsData = children(data) || [];
      node.children = kidsData.length === 0 ? null : kidsData.map((kd) => _wrap(kd, node));
      if (node.children) {
        Object.assign(node, node.children.reduce(
          (hl, kid) => ({
            height: Math.max(hl.height, kid.height + 1),
            length: hl.length + kid.length
          }),
          node
        ));
      }
      return node;
    };
    return _wrap(treeData, null);
  }
  Object.assign(layout, {
    nodeSize(arg) {
      return arguments.length ? (opts.nodeSize = arg, layout) : opts.nodeSize;
    },
    spacing(arg) {
      return arguments.length ? (opts.spacing = arg, layout) : opts.spacing;
    },
    children(arg) {
      return arguments.length ? (opts.children = arg, layout) : opts.children;
    },
    hierarchy(treeData, children) {
      const kids = typeof children === "undefined" ? opts.children : children;
      return wrap(getFlexNode(), treeData, kids);
    },
    dump(tree) {
      const nodeSize = accessor("nodeSize");
      const _dump = (i0) => (node) => {
        const i1 = i0 + "  ";
        const i2 = i0 + "    ";
        const { x, y } = node;
        const size = nodeSize(node);
        const kids = node.children || [];
        const kdumps = kids.length === 0 ? " " : `,${i1}children: [${i2}${kids.map(_dump(i2)).join(i2)}${i1}],${i0}`;
        return `{ size: [${size.join(", ")}],${i1}x: ${x}, y: ${y}${kdumps}},`;
      };
      return _dump("\n")(tree);
    }
  });
  return layout;
}
flextree.version = version;
var layoutChildren = (w, y = 0) => {
  w.y = y;
  (w.children || []).reduce((acc, kid) => {
    const [i, lastLows] = acc;
    layoutChildren(kid, w.y + w.ySize);
    const lowY = (i === 0 ? kid.lExt : kid.rExt).bottom;
    if (i !== 0) separate(w, i, lastLows);
    const lows = updateLows(lowY, i, lastLows);
    return [i + 1, lows];
  }, [0, null]);
  shiftChange(w);
  positionRoot(w);
  return w;
};
var resolveX = (w, prevSum, parentX) => {
  if (typeof prevSum === "undefined") {
    prevSum = -w.relX - w.prelim;
    parentX = 0;
  }
  const sum = prevSum + w.relX;
  w.relX = sum + w.prelim - parentX;
  w.prelim = 0;
  w.x = parentX + w.relX;
  (w.children || []).forEach((k) => resolveX(k, sum, w.x));
  return w;
};
var shiftChange = (w) => {
  (w.children || []).reduce((acc, child) => {
    const [lastShiftSum, lastChangeSum] = acc;
    const shiftSum = lastShiftSum + child.shift;
    const changeSum = lastChangeSum + shiftSum + child.change;
    child.relX += changeSum;
    return [shiftSum, changeSum];
  }, [0, 0]);
};
var separate = (w, i, lows) => {
  const lSib = w.children[i - 1];
  const curSubtree = w.children[i];
  let rContour = lSib;
  let rSumMods = lSib.relX;
  let lContour = curSubtree;
  let lSumMods = curSubtree.relX;
  let isFirst = true;
  while (rContour && lContour) {
    if (rContour.bottom > lows.lowY) lows = lows.next;
    const dist = rSumMods + rContour.prelim - (lSumMods + lContour.prelim) + rContour.xSize / 2 + lContour.xSize / 2 + rContour.spacing(lContour);
    if (dist > 0 || dist < 0 && isFirst) {
      lSumMods += dist;
      moveSubtree(curSubtree, dist);
      distributeExtra(w, i, lows.index, dist);
    }
    isFirst = false;
    const rightBottom = rContour.bottom;
    const leftBottom = lContour.bottom;
    if (rightBottom <= leftBottom) {
      rContour = nextRContour(rContour);
      if (rContour) rSumMods += rContour.relX;
    }
    if (rightBottom >= leftBottom) {
      lContour = nextLContour(lContour);
      if (lContour) lSumMods += lContour.relX;
    }
  }
  if (!rContour && lContour) setLThr(w, i, lContour, lSumMods);
  else if (rContour && !lContour) setRThr(w, i, rContour, rSumMods);
};
var moveSubtree = (subtree, distance) => {
  subtree.relX += distance;
  subtree.lExtRelX += distance;
  subtree.rExtRelX += distance;
};
var distributeExtra = (w, curSubtreeI, leftSibI, dist) => {
  const curSubtree = w.children[curSubtreeI];
  const n = curSubtreeI - leftSibI;
  if (n > 1) {
    const delta = dist / n;
    w.children[leftSibI + 1].shift += delta;
    curSubtree.shift -= delta;
    curSubtree.change -= dist - delta;
  }
};
var nextLContour = (w) => {
  return w.hasChildren ? w.firstChild : w.lThr;
};
var nextRContour = (w) => {
  return w.hasChildren ? w.lastChild : w.rThr;
};
var setLThr = (w, i, lContour, lSumMods) => {
  const firstChild = w.firstChild;
  const lExt = firstChild.lExt;
  const curSubtree = w.children[i];
  lExt.lThr = lContour;
  const diff = lSumMods - lContour.relX - firstChild.lExtRelX;
  lExt.relX += diff;
  lExt.prelim -= diff;
  firstChild.lExt = curSubtree.lExt;
  firstChild.lExtRelX = curSubtree.lExtRelX;
};
var setRThr = (w, i, rContour, rSumMods) => {
  const curSubtree = w.children[i];
  const rExt = curSubtree.rExt;
  const lSib = w.children[i - 1];
  rExt.rThr = rContour;
  const diff = rSumMods - rContour.relX - curSubtree.rExtRelX;
  rExt.relX += diff;
  rExt.prelim -= diff;
  curSubtree.rExt = lSib.rExt;
  curSubtree.rExtRelX = lSib.rExtRelX;
};
var positionRoot = (w) => {
  if (w.hasChildren) {
    const k0 = w.firstChild;
    const kf = w.lastChild;
    const prelim = (k0.prelim + k0.relX - k0.xSize / 2 + kf.relX + kf.prelim + kf.xSize / 2) / 2;
    Object.assign(w, {
      prelim,
      lExt: k0.lExt,
      lExtRelX: k0.lExtRelX,
      rExt: kf.rExt,
      rExtRelX: kf.rExtRelX
    });
  }
};
var updateLows = (lowY, index, lastLows) => {
  while (lastLows !== null && lowY >= lastLows.lowY)
    lastLows = lastLows.next;
  return {
    lowY,
    index,
    next: lastLows
  };
};

// node_modules/@markmap/render/dist/index.js
var SAFE_URL = /^(?:https?:|mailto:|tel:|#|\/|\.{1,2}\/|[^:/?#]*(?:[/?#]|$))/i;
function sanitizeUrl(url) {
  const trimmed = url.trim();
  return SAFE_URL.test(trimmed) ? trimmed : void 0;
}
var PLACEHOLDER = {
  width: 40,
  height: 30
};
var DEFAULT_MAX_WIDTH = 320;
var DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;
function sanitizeImageUrl(url) {
  const trimmed = url.trim();
  return DATA_IMAGE.test(trimmed) ? trimmed : sanitizeUrl(trimmed);
}
function browserLoader() {
  if (typeof Image === "undefined") return void 0;
  return (src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.addEventListener("load", () => resolve({
      width: img.naturalWidth,
      height: img.naturalHeight
    }));
    img.addEventListener("error", () => reject(/* @__PURE__ */ new Error(`Could not load ${src}`)));
    img.src = src;
  });
}
function fit(given, natural) {
  const { width, height } = given;
  if (width && height) return {
    width,
    height
  };
  if (!natural?.width || !natural.height) return void 0;
  const ratio = natural.width / natural.height;
  if (width) return {
    width,
    height: width / ratio
  };
  if (height) return {
    width: height * ratio,
    height
  };
  return natural;
}
var guess = ({ width, height }) => width || height ? {
  width: width ?? height,
  height: height ?? width
} : PLACEHOLDER;
function altSize(alt, style, ctx) {
  const { font } = style;
  return {
    width: ctx.measurer.measure(alt, font),
    height: font.lineHeight,
    baseline: (font.lineHeight + font.size * 0.7) / 2
  };
}
function altText(alt, box, style, ctx) {
  if (!alt) return [];
  const { baseline } = altSize(alt, style, ctx);
  const run = {
    text: alt,
    x: 0,
    y: baseline,
    font: style.font,
    fill: style.fill
  };
  return [{
    kind: "text",
    x: box.x,
    y: box.y,
    runs: [run]
  }];
}
function createImageContent(options = {}) {
  const loadSize = options.loadSize ?? browserLoader();
  const allow = options.allow ?? (() => true);
  const sizes = /* @__PURE__ */ new Map();
  const loading = /* @__PURE__ */ new Map();
  const load = (src, ctx) => {
    if (!loadSize || sizes.has(src)) return;
    let task = loading.get(src);
    if (!task) {
      task = loadSize(src).then((size) => sizes.set(src, size), () => sizes.set(src, null)).finally(() => loading.delete(src));
      loading.set(src, task);
    }
    ctx.defer?.(task);
  };
  const imageSize = (inline, ctx) => {
    const src = sanitizeImageUrl(inline.url);
    if (!src || !allow(src)) return void 0;
    const given = inline.data ?? {};
    const natural = sizes.get(src);
    let size = fit(given, natural ?? void 0);
    if (!size) {
      if (natural === null) return void 0;
      load(src, ctx);
      size = guess(given);
    }
    const max = ctx.wrapWidth && ctx.wrapWidth > 0 ? ctx.wrapWidth : options.maxWidth ?? DEFAULT_MAX_WIDTH;
    return size.width > max ? {
      width: max,
      height: size.height * max / size.width
    } : size;
  };
  return {
    name: "images",
    atoms: { image: {
      measure(inline, style, ctx) {
        const size = imageSize(inline, ctx);
        return size ? {
          ...size,
          baseline: size.height
        } : altSize(inline.alt ?? "", style, ctx);
      },
      render(inline, box, style, ctx) {
        const src = imageSize(inline, ctx) && sanitizeImageUrl(inline.url);
        const alt = altText(inline.alt, box, style, ctx);
        if (!src) return alt;
        const { x, y, width: w, height: h } = box;
        const image = {
          kind: "image",
          x,
          y,
          w,
          h,
          src
        };
        if (alt.length) image.fallback = [{
          kind: "group",
          clip: box,
          children: alt
        }];
        return [image];
      }
    } }
  };
}
var imageContent = createImageContent();
function layoutTree(root, options) {
  const { sizes, folded, levelGap = 80, siblingGap = 5 } = options;
  const sizeOf = (node) => {
    const size = sizes.get(node.id);
    if (!size) throw new Error(`Missing size for node ${node.id}`);
    return size;
  };
  const layout = flextree({
    children: (node) => folded?.has(node.id) ? void 0 : node.children,
    nodeSize: (h) => {
      const { width, height } = sizeOf(h.data);
      return [height, width + levelGap];
    },
    spacing: (a, b) => a.parent === b.parent ? siblingGap : siblingGap * 2
  });
  const tree = layout.hierarchy(root);
  layout(tree);
  const nodes = [];
  const byId = /* @__PURE__ */ new Map();
  const convert = (h, parent) => {
    const { width, height } = sizeOf(h.data);
    const item = {
      node: h.data,
      parent,
      children: [],
      depth: h.depth,
      folded: !!folded?.has(h.data.id) && h.data.children.length > 0,
      rect: {
        x: h.y,
        y: h.x - height / 2,
        width,
        height
      },
      direction: "right"
    };
    nodes.push(item);
    byId.set(item.node.id, item);
    for (const child of h.children ?? []) item.children.push(convert(child, item));
    return item;
  };
  convert(tree);
  return {
    nodes,
    byId,
    bounds: unionRects(nodes.map((n) => n.rect))
  };
}
var treeLayout = {
  name: "tree",
  layout: layoutTree
};
function leafCount(node) {
  return node.children.length ? node.children.reduce((sum, c) => sum + leafCount(c), 0) : 1;
}
function splitBranches(children) {
  const weights = children.map(leafCount);
  const total = weights.reduce((a, b) => a + b, 0);
  let best = children.length;
  let bestDiff = Infinity;
  let right = 0;
  for (let k = 1; k <= children.length; k++) {
    right += weights[k - 1];
    const diff = Math.abs(right - (total - right));
    if (diff <= bestDiff) {
      best = k;
      bestDiff = diff;
    }
  }
  return best;
}
function layoutTwoSided(root, options) {
  if (options.folded?.has(root.id) || !root.children.length || (!options.branchSide && root.children.length < 2)) return layoutTree(root, options);
  const split = options.branchSide ? 0 : splitBranches(root.children);
  const side = (children) => layoutTree({
    ...root,
    children
  }, options);
  const right = side(options.branchSide ? root.children.filter(child => options.branchSide(child) !== "left") : root.children.slice(0, split));
  const left = side(options.branchSide ? root.children.filter(child => options.branchSide(child) === "left") : root.children.slice(split));
  const rootRect = right.nodes[0].rect;
  const place = /* @__PURE__ */ new Map();
  for (const item of right.nodes) place.set(item.node.id, {
    rect: item.rect,
    direction: "right"
  });
  for (const item of left.nodes.slice(1)) {
    const { rect } = item;
    const x = rootRect.x * 2 + rootRect.width - rect.x - rect.width;
    place.set(item.node.id, {
      rect: {
        ...rect,
        x
      },
      direction: "left"
    });
  }
  const nodes = [];
  const byId = /* @__PURE__ */ new Map();
  const visit = (node, depth, parent) => {
    const { rect, direction } = place.get(node.id);
    const folded = !!options.folded?.has(node.id) && node.children.length > 0;
    const item = {
      node,
      parent,
      children: [],
      depth,
      folded,
      rect,
      direction
    };
    nodes.push(item);
    byId.set(node.id, item);
    if (!folded) for (const child of node.children) item.children.push(visit(child, depth + 1, item));
    return item;
  };
  visit(root, 0);
  return {
    nodes,
    byId,
    bounds: unionRects(nodes.map((n) => n.rect))
  };
}
var twoSidedLayout = {
  name: "two-sided",
  layout: layoutTwoSided
};
var SIBLING_GAP_FACTOR = 3;
function layoutOrgChart(root, options) {
  const { sizes, folded, levelGap = 80, siblingGap = 5 } = options;
  const scaledGap = siblingGap * SIBLING_GAP_FACTOR;
  const sizeOf = (node) => {
    const size = sizes.get(node.id);
    if (!size) throw new Error(`Missing size for node ${node.id}`);
    return size;
  };
  const layout = flextree({
    children: (node) => folded?.has(node.id) ? void 0 : node.children,
    nodeSize: (h) => {
      const { width, height } = sizeOf(h.data);
      return [width, height + levelGap];
    },
    spacing: (a, b) => a.parent === b.parent ? scaledGap : scaledGap * 2
  });
  const tree = layout.hierarchy(root);
  layout(tree);
  const nodes = [];
  const byId = /* @__PURE__ */ new Map();
  const convert = (h, parent) => {
    const { width, height } = sizeOf(h.data);
    const item = {
      node: h.data,
      parent,
      children: [],
      depth: h.depth,
      folded: !!folded?.has(h.data.id) && h.data.children.length > 0,
      rect: {
        x: h.x - width / 2,
        y: h.y,
        width,
        height
      },
      direction: "bottom"
    };
    nodes.push(item);
    byId.set(item.node.id, item);
    for (const child of h.children ?? []) item.children.push(convert(child, item));
    return item;
  };
  convert(tree);
  return {
    nodes,
    byId,
    bounds: unionRects(nodes.map((n) => n.rect))
  };
}
var orgChartLayout = {
  name: "org-chart",
  layout: layoutOrgChart
};
function branchIndex(path, count2, colorDepth = 0) {
  const id = colorDepth > 0 && path.length > colorDepth ? path[colorDepth - 1] : path.at(-1);
  return Number.parseInt(hashString(id), 36) % Math.max(1, count2);
}
var DEFAULT_COLORS = [
  "#1f77b4",
  "#ff7f0e",
  "#2ca02c",
  "#d62728",
  "#9467bd",
  "#8c564b",
  "#e377c2",
  "#7f7f7f",
  "#bcbd22",
  "#17becf"
];
function branchColors(options) {
  const colors = options.color?.length ? options.color : DEFAULT_COLORS;
  const colorDepth = options.colorDepth ?? 0;
  return {
    tokens: Object.fromEntries(colors.map((color, i) => [`mm-branch-${i}`, color])),
    colorOf: (path) => `var(--mm-branch-${branchIndex(path, colors.length, colorDepth)})`
  };
}
var CONTENT_TOKENS = {
  "mm-link": "#0097e6",
  "mm-code-bg": "#f0f0f0",
  "mm-code-text": "#555",
  "mm-mark-bg": "#ffeaa7",
  "mm-checkbox": "#555",
  "mm-note-dot": "#999",
  "mm-syntax-keyword": "#cf222e",
  "mm-syntax-string": "#0a3069",
  "mm-syntax-comment": "#6e7781",
  "mm-syntax-number": "#0550ae",
  "mm-syntax-title": "#8250df",
  "mm-syntax-attr": "#116329"
};
var DARK_CONTENT_TOKENS = {
  "mm-link": "#4fb3f6",
  "mm-code-bg": "#2f2f33",
  "mm-code-text": "#d4d4d4",
  "mm-mark-bg": "#6b5a1e",
  "mm-checkbox": "#bbb",
  "mm-note-dot": "#888",
  "mm-syntax-keyword": "#ff7b72",
  "mm-syntax-string": "#a5d6ff",
  "mm-syntax-comment": "#8b949e",
  "mm-syntax-number": "#79c0ff",
  "mm-syntax-title": "#d2a8ff",
  "mm-syntax-attr": "#7ee787"
};
var SYSTEM_FONT = {
  family: '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif',
  size: 16,
  weight: 400,
  style: "normal",
  lineHeight: 20
};
var CODE_FONT = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
function alignFor(direction) {
  if (direction === "left") return "end";
  if (direction === "right") return "start";
  return "center";
}
function sCurve(from, to) {
  const vertical = from.side === "top" || from.side === "bottom";
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const controls = vertical ? `${from.x},${my},${to.x},${my}` : `${mx},${from.y},${mx},${to.y}`;
  return `M${from.x},${from.y}C${controls},${to.x},${to.y}`;
}
function sidePoint(width, height, side, gap = 0) {
  if (side === "left") return {
    x: -gap,
    y: height / 2
  };
  if (side === "right") return {
    x: width + gap,
    y: height / 2
  };
  if (side === "top") return {
    x: width / 2,
    y: -gap
  };
  return {
    x: width / 2,
    y: height + gap
  };
}
var RADIUS = 8;
var TOGGLE_RADIUS = 5;
function createCardsTheme(options = {}) {
  const { tokens: branchTokens, colorOf } = branchColors(options);
  return {
    name: "cards",
    options: {
      color: validators.colors(),
      colorDepth: validators.number(0, true)
    },
    configure: (next) => createCardsTheme({
      ...options,
      ...next
    }),
    tokens: {
      "mm-text": "#222",
      "mm-bg": "#f6f7f9",
      "mm-card-bg": "#fff",
      ...CONTENT_TOKENS,
      ...branchTokens
    },
    darkTokens: {
      "mm-text": "#e6e6e6",
      "mm-bg": "#17181b",
      "mm-card-bg": "#25262b",
      ...DARK_CONTENT_TOKENS
    },
    font: SYSTEM_FONT,
    codeFontFamily: CODE_FONT,
    textFill: "var(--mm-text)",
    node: {
      padding: [
        6,
        12,
        6,
        12
      ],
      minHeight: 32,
      textAlign: (ctx) => alignFor(ctx.direction),
      presence: (presence, box) => ({
        opacity: presence,
        transform: scaleAround(0.6 + 0.4 * presence, box.width / 2, box.height / 2)
      }),
      render(_node, box, ctx) {
        const color = colorOf(ctx.path);
        const card = {
          kind: "rect",
          x: 0,
          y: 0,
          w: box.width,
          h: box.height,
          r: RADIUS,
          fill: "var(--mm-card-bg)",
          stroke: color,
          strokeWidth: ctx.depth === 0 ? 2.5 : 1.5
        };
        if (!ctx.hasChildren) return [card];
        const at = sidePoint(box.width, box.height, ctx.direction);
        return [card, {
          kind: "rect",
          x: at.x - TOGGLE_RADIUS,
          y: at.y - TOGGLE_RADIUS,
          w: 10,
          h: 10,
          r: TOGGLE_RADIUS,
          fill: ctx.folded ? color : "var(--mm-card-bg)",
          stroke: color,
          strokeWidth: 1.5
        }];
      },
      anchor(rect, side) {
        const at = sidePoint(rect.width, rect.height, side);
        return {
          x: rect.x + at.x,
          y: rect.y + at.y,
          side
        };
      }
    },
    edge: { render: (from, to, ctx) => [{
      kind: "path",
      d: sCurve(from, to),
      stroke: colorOf(ctx.node.path),
      strokeWidth: 1.5
    }] }
  };
}
var cardsTheme = createCardsTheme();
var CIRCLE_RADIUS = 6;
var TOP_GAP = 4;
var lineWidth = (depth) => 1 + 3 / 2 ** depth;
function createClassicTheme(options = {}) {
  const { tokens: branchTokens, colorOf } = branchColors(options);
  return {
    name: "classic",
    options: {
      color: validators.colors(),
      colorDepth: validators.number(0, true)
    },
    configure: (next) => createClassicTheme({
      ...options,
      ...next
    }),
    tokens: {
      "mm-text": "#333",
      "mm-bg": "#fff",
      "mm-toggle-bg": "#fff",
      ...CONTENT_TOKENS,
      ...branchTokens
    },
    darkTokens: {
      "mm-text": "#ddd",
      "mm-bg": "#1e1e1e",
      "mm-toggle-bg": "#1e1e1e",
      ...DARK_CONTENT_TOKENS
    },
    font: SYSTEM_FONT,
    codeFontFamily: CODE_FONT,
    textFill: "var(--mm-text)",
    node: {
      padding: [
        0,
        8,
        0,
        8
      ],
      minHeight: 16,
      textAlign: (ctx) => alignFor(ctx.direction),
      render(_node, box, ctx) {
        const color = colorOf(ctx.path);
        const width = lineWidth(ctx.depth);
        const y = box.height + width / 2;
        const cx = {
          left: 0,
          right: box.width,
          top: box.width / 2,
          bottom: box.width / 2
        }[ctx.direction];
        const chrome = [{
          kind: "path",
          d: `M0,${y}H${box.width}`,
          stroke: color,
          strokeWidth: width
        }];
        if (!ctx.hasChildren) return chrome;
        return [...chrome, {
          kind: "rect",
          x: cx - CIRCLE_RADIUS,
          y: y - CIRCLE_RADIUS,
          w: 12,
          h: 12,
          r: CIRCLE_RADIUS,
          fill: ctx.folded ? color : "var(--mm-toggle-bg)",
          stroke: color,
          strokeWidth: 1.5
        }];
      },
      anchor(rect, side, ctx) {
        const y = rect.y + rect.height + lineWidth(ctx.depth) / 2;
        if (side === "left") return {
          x: rect.x,
          y,
          side
        };
        if (side === "right") return {
          x: rect.x + rect.width,
          y,
          side
        };
        return {
          x: rect.x + rect.width / 2,
          y: side === "top" ? rect.y - TOP_GAP : y,
          side
        };
      }
    },
    edge: { render: (from, to, ctx) => [{
      kind: "path",
      d: sCurve(from, to),
      stroke: colorOf(ctx.node.path),
      strokeWidth: lineWidth(ctx.node.depth)
    }] }
  };
}
var classicTheme = createClassicTheme();
var GAP = 6;
var DOT_RADIUS = 3.5;
var minimalTheme = {
  name: "minimal",
  tokens: {
    "mm-text": "#333",
    "mm-bg": "#fff",
    "mm-edge": "#c4c4c4",
    ...CONTENT_TOKENS
  },
  darkTokens: {
    "mm-text": "#ddd",
    "mm-bg": "#1e1e1e",
    "mm-edge": "#555",
    ...DARK_CONTENT_TOKENS
  },
  font: SYSTEM_FONT,
  codeFontFamily: CODE_FONT,
  textFill: "var(--mm-text)",
  node: {
    padding: [
      2,
      4,
      2,
      4
    ],
    textAlign: (ctx) => alignFor(ctx.direction),
    render(_node, box, ctx) {
      if (!ctx.hasChildren) return [];
      const at = sidePoint(box.width, box.height, ctx.direction, GAP);
      return [{
        kind: "rect",
        x: at.x - DOT_RADIUS,
        y: at.y - DOT_RADIUS,
        w: DOT_RADIUS * 2,
        h: DOT_RADIUS * 2,
        r: DOT_RADIUS,
        fill: ctx.folded ? "var(--mm-edge)" : "var(--mm-bg)",
        stroke: "var(--mm-edge)",
        strokeWidth: 1.5
      }];
    },
    anchor(rect, side) {
      const at = sidePoint(rect.width, rect.height, side, GAP);
      return {
        x: rect.x + at.x,
        y: rect.y + at.y,
        side
      };
    }
  },
  edge: { render: (from, to) => [{
    kind: "path",
    d: sCurve(from, to),
    stroke: "var(--mm-edge)",
    strokeWidth: 1
  }] }
};
var builtinLayouts = Object.freeze({
  [treeLayout.name]: treeLayout,
  [twoSidedLayout.name]: twoSidedLayout,
  [orgChartLayout.name]: orgChartLayout
});
var builtinThemes = Object.freeze({
  [classicTheme.name]: classicTheme,
  [cardsTheme.name]: cardsTheme,
  [minimalTheme.name]: minimalTheme
});
var segmenter = new Intl.Segmenter(void 0, { granularity: "word" });
var graphemes = new Intl.Segmenter(void 0, { granularity: "grapheme" });
export { layoutTwoSided, splitBranches, leafCount }
