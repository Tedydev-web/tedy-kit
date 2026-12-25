const listed = (short, long, maxOperands = Infinity) => ({ short, long: new Set(long.split(" ")), maxOperands });

export const READ_FLAGS = {
  sort: listed(
    "bCcdfghiMmnRrsuVzk:S:t:",
    "check dictionary-order field-separator= general-numeric-sort human-numeric-sort ignore-case ignore-leading-blanks ignore-nonprinting key= merge month-sort numeric-sort random-sort reverse sort= stable unique version-sort zero-terminated",
  ),
  uniq: listed("cDdiuzf:s:w:", "all-repeated check-chars= count group ignore-case repeated skip-chars= skip-fields= unique zero-terminated", 0),
  tree: listed(
    "0123456789AaCcDdFfgHhIiJLlNnPpQqrSsTtUuvXx",
    "charset condense device dirsfirst du filelimit filesfirst fromfile gitignore help ignore-case inodes matchdirs metafirst nolinks noreport prune si sort timefmt version",
  ),
  base64: listed("Ddib:w:", "break= decode ignore-garbage wrap="),
  file: listed("0bcdhikLlNnprsvzF:e:f:m:", "brief dereference extension keep-going mime mime-encoding mime-type no-dereference no-pad print0 raw separator= uncompress version"),
  rg: listed(
    ".0abcFHhIiLlNnoPpqSsUuVvwxA:B:C:d:E:e:f:g:j:M:m:r:T:t:",
    "after-context= before-context= binary block-buffered byte-offset case-sensitive color= colors= column context-separator= context= count count-matches crlf dfa-size-limit= encoding= engine= field-context-separator= field-match-separator= file= files files-with-matches files-without-match fixed-strings follow glob-case-insensitive glob= heading help hidden iglob= ignore-case ignore-file-case-insensitive ignore-file= include-zero invert-match json line-buffered line-number line-regexp max-columns-preview max-columns= max-count= max-depth= max-filesize= mmap multiline multiline-dotall no-binary no-column no-config no-context-separator no-crlf no-filename no-fixed-strings no-follow no-heading no-hidden no-ignore no-ignore-dot no-ignore-exclude no-ignore-files no-ignore-global no-ignore-messages no-ignore-parent no-ignore-vcs no-invert-match no-json no-line-number no-messages no-mmap no-multiline no-pre no-require-git no-stats no-text no-trim no-unicode null null-data one-file-system only-matching passthru path-separator= pcre2 pcre2-version pretty quiet regex-size-limit= regexp= replace= smart-case sort= sortr= stats stop-on-nonmatch text threads= trim type-add= type-clear= type-list type-not= type= unrestricted version vimgrep with-filename word-regexp",
  ),
  "git grep": listed(
    "0123456789acEFGHhIiLlnoPpqrvWwzA:B:C:e:f:m:",
    "after-context= all-match and basic-regexp before-context= break cached color column context= count exclude-standard extended-regexp files-with-matches files-without-match fixed-strings full-name function-context heading ignore-case invert-match line-number max-count= max-depth= name-only no-color no-exclude-standard no-index not null only-matching or perl-regexp quiet recurse-submodules recursive show-function text threads= untracked word-regexp",
  ),
};

const FIND_READS = new Set(
  "-H -L -P -E -a -amin -and -anewer -atime -cmin -cnewer -ctime -daystart -depth -empty -executable -false -follow -fstype -gid -group -ilname -iname -inum -ipath -iregex -iwholename -links -lname -ls -maxdepth -mindepth -mmin -mount -mtime -name -newer -nogroup -noleaf -not -nouser -o -or -path -perm -print -print0 -printf -prune -quit -readable -regex -regextype -samefile -size -true -type -uid -used -user -wholename -writable -xdev -xtype".split(" "),
);

export const unlistedFindTest = (args) => args.find((arg) => /^-./.test(arg) && !FIND_READS.has(arg) && !/^-(?:\d|newer[aBcm][aBcmt]$)/.test(arg));

export function unlistedFlag(args, { short, long, maxOperands }) {
  let operands = 0;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--") {
      operands += args.length - index - 1;
      break;
    }
    if (arg.startsWith("--")) {
      const name = arg.slice(2).split("=")[0];
      if (long.has(`${name}=`)) index += arg.includes("=") ? 0 : 1;
      else if (!long.has(name)) return arg;
      continue;
    }
    if (!/^-./.test(arg)) {
      operands += 1;
      continue;
    }
    for (let at = 1; at < arg.length; at += 1) {
      const found = arg[at] === ":" ? -1 : short.indexOf(arg[at]);
      if (found < 0) return arg;
      if (short[found + 1] !== ":") continue;
      if (at === arg.length - 1) index += 1;
      break;
    }
  }
  return operands > maxOperands ? args.at(-1) : null;
}

export const OPTION_NAME_START = /^(?:--?[A-Za-z-]*)?$/;
const PLAIN_EXPANSION = /^\$(?:\{\w|[^{])/;
const EXPANDS = /[A-Za-z0-9_{(@*#!$-]/;

export function shellBuiltWord(segment, riskyGlob) {
  const wordEnd = /\s|$/g;
  const rest = (at) => {
    wordEnd.lastIndex = at;
    return segment.slice(at, wordEnd.exec(segment).index);
  };
  let quote = "";
  let word = "";
  for (let at = 0; at < segment.length; at += 1) {
    const char = segment[at];
    if (quote === "'") {
      if (char === "'") quote = "";
      else word += char;
    } else if (char === "\\") {
      at += 1;
      word += segment[at] ?? "";
    } else if (char === "$" && !quote && /^'[^']*\\/.test(segment.slice(at + 1))) return rest(at);
    else if (char === "$" && !quote && /['"]/.test(segment[at + 1] ?? "")) continue;
    else if (char === "$" && EXPANDS.test(segment[at + 1] ?? "") && !(quote && /^[^-]/.test(word) && PLAIN_EXPANSION.test(segment.slice(at, at + 3)))) return rest(at);
    else if (char === '"' || (char === "'" && !quote)) quote = quote === char ? "" : char;
    else if (quote) word += char;
    else if (/\s/.test(char)) word = "";
    else if (char === "{" && OPTION_NAME_START.test(word) && /[^\s}]/.test(segment[at + 1] ?? "")) return rest(at);
    else if (/[*?[]/.test(char) && riskyGlob(word, () => rest(at))) return rest(at);
    else word += char;
  }
  return null;
}
