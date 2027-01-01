"""A terminal that remembers what is on its screen, and draws it as a picture."""
import codecs
import fcntl
import os
import pty
import re
import select
import signal
import struct
import termios
import time
import unicodedata

from PIL import Image, ImageDraw, ImageFont

BOLD, DIM, ITALIC, UNDERLINE, INVERSE, STRIKE = 1, 2, 4, 8, 16, 32
BLANK = (None, None, 0)
ANSI = [0, 0x800000, 0x8000, 0x808000, 0x80, 0x800080, 0x8080, 0xC0C0C0, 0x808080, 0xFF0000, 0xFF00, 0xFFFF00, 0xFF, 0xFF00FF, 0xFFFF, 0xFFFFFF]


def color_256(n):
    if n < 16:
        return ANSI[n]
    if n < 232:
        n -= 16
        steps = [0, 95, 135, 175, 215, 255]
        return steps[n // 36] << 16 | steps[n // 6 % 6] << 8 | steps[n % 6]
    grey = 8 + 10 * (n - 232)
    return grey << 16 | grey << 8 | grey


class Screen:
    """The part of a terminal that Gambit uses. A cell is (character, (foreground, background, flags))."""

    def __init__(self, cols, rows, answer=lambda data: None):
        self.cols, self.rows, self.answer = cols, rows, answer
        self.x = self.y = 0
        self.style, self.saved, self.last, self.rest = BLANK, (0, 0), " ", ""
        self.top, self.bottom = 0, rows - 1
        self.cells = [[(" ", BLANK)] * cols for _ in range(rows)]

    def text(self):
        return "\n".join("".join(char for char, _ in row).rstrip() for row in self.cells)

    def feed(self, text):
        self.rest += text
        while self.rest:
            if self.rest[0] != "\x1b":
                char, self.rest = self.rest[0], self.rest[1:]
                self.plain(char)
            elif not self.escape():
                return

    def escape(self):
        """Takes one escape sequence. False while its end is not there yet."""
        rest = self.rest
        if len(rest) < 2:
            return False
        kind = rest[1]
        if kind == "[":
            found = re.match(r"\x1b\[([0-9;:?<=>!]*)([ -/]*)([@-~])", rest)
            if not found:
                return False
            self.rest = rest[found.end():]
            if not found[2]:
                self.control(found[1], found[3])
            return True
        if kind in "]P_^X":
            end = re.search(r"\x07|\x1b\\" if kind == "]" else r"\x1b\\", rest[2:])
            if not end:
                return False
            self.rest = rest[2 + end.end():]
            return True
        if kind in "()*+#%":
            if len(rest) < 3:
                return False
            self.rest = rest[3:]
            return True
        if kind == "7":
            self.saved = (self.x, self.y)
        elif kind == "8":
            self.x, self.y = self.saved
        elif kind == "M":
            self.y = max(0, self.y - 1)
        self.rest = rest[2:]
        return True

    def plain(self, char):
        if char == "\r":
            self.x = 0
        elif char == "\n":
            self.down()
        elif char == "\b":
            self.x = max(0, self.x - 1)
        elif char == "\t":
            self.x = min(self.cols - 1, (self.x // 8 + 1) * 8)
        elif char >= " ":
            self.put(char)

    def down(self):
        if self.y == self.bottom:
            self.scroll(1, BLANK)
        else:
            self.y = min(self.rows - 1, self.y + 1)

    def scroll(self, count, style):
        for _ in range(abs(count)):
            self.cells.pop(self.top if count > 0 else self.bottom)
            self.cells.insert(self.bottom if count > 0 else self.top, [(" ", style)] * self.cols)

    def put(self, char):
        if unicodedata.combining(char) or char in "\ufe0f\ufe0e\u200d":
            return
        width = 2 if unicodedata.east_asian_width(char) in "WF" else 1
        if self.x + width > self.cols:
            self.x = 0
            self.down()
        self.cells[self.y][self.x] = (char, self.style)
        if width == 2:
            self.cells[self.y][self.x + 1] = ("", self.style)
        self.x, self.last = self.x + width, char

    def control(self, given, kind):
        if given[:1] in ("?", ">", "<", "="):
            return
        if kind == "m":
            return self.colors(given)
        if kind == "n" and given == "6":
            return self.answer(b"\x1b[%d;%dR" % (self.y + 1, self.x + 1))
        if kind == "c":
            return self.answer(b"\x1b[?62;22c")
        values = [int(v) if v.isdigit() else 0 for v in re.split("[;:]", given)]
        first, count = values[0], max(1, values[0])
        empty = (" ", (None, self.style[1], 0))
        row = self.cells[self.y]
        if kind in "Hf":
            self.y = min(self.rows - 1, count - 1)
            self.x = min(self.cols - 1, max(1, values[1]) - 1) if len(values) > 1 else 0
        elif kind == "A":
            self.y = max(0, self.y - count)
        elif kind in "BE":
            self.y = min(self.rows - 1, self.y + count)
            self.x = 0 if kind == "E" else self.x
        elif kind == "C":
            self.x = min(self.cols - 1, self.x + count)
        elif kind == "D":
            self.x = max(0, self.x - count)
        elif kind in "G`":
            self.x = min(self.cols - 1, count - 1)
        elif kind == "d":
            self.y = min(self.rows - 1, count - 1)
        elif kind == "K":
            begin, end = [(self.x, self.cols), (0, self.x + 1), (0, self.cols)][first]
            row[begin:end] = [empty] * (end - begin)
        elif kind == "J":
            here = (self.y, self.x)
            for y in range(self.rows):
                for x in range(self.cols):
                    if first >= 2 or (first == 0 and (y, x) >= here) or (first == 1 and (y, x) <= here):
                        self.cells[y][x] = empty
        elif kind == "X":
            end = min(self.cols, self.x + count)
            row[self.x:end] = [empty] * (end - self.x)
        elif kind == "P":
            del row[self.x:self.x + count]
            row += [empty] * (self.cols - len(row))
        elif kind == "@":
            row[self.x:self.x] = [empty] * count
            del row[self.cols:]
        elif kind == "b":
            for _ in range(count):
                self.put(self.last)
        elif kind == "r":
            self.top = count - 1
            self.bottom = (values[1] if len(values) > 1 and values[1] else self.rows) - 1
            self.x = self.y = 0
        elif kind in "ST":
            self.scroll(count if kind == "S" else -count, empty[1])
        elif kind in "LM":
            for _ in range(count):
                self.cells.pop(self.bottom if kind == "L" else self.y)
                self.cells.insert(self.y if kind == "L" else self.bottom, [empty] * self.cols)

    def colors(self, given):
        values = [int(v) if v.isdigit() else 0 for v in given.replace(":", ";").split(";")]
        front, back, flags = self.style
        at = 0
        while at < len(values):
            code = values[at]
            if code == 0:
                front, back, flags = BLANK
            elif code in (1, 2, 3, 4):
                flags |= 1 << (code - 1)
            elif code in (7, 9):
                flags |= INVERSE if code == 7 else STRIKE
            elif code in (22, 23, 24, 27, 29):
                flags &= ~{22: BOLD | DIM, 23: ITALIC, 24: UNDERLINE, 27: INVERSE, 29: STRIKE}[code]
            elif code in (38, 48):
                if values[at + 1] == 2:
                    # With colons there can be an empty field for the color space in front.
                    skip = 1 if "::" in given else 0
                    red, green, blue = values[at + 2 + skip:at + 5 + skip]
                    color, at = red << 16 | green << 8 | blue, at + 4 + skip
                else:
                    color, at = color_256(values[at + 2]), at + 2
                front, back = (color, back) if code == 38 else (front, color)
            elif 30 <= code <= 37 or 90 <= code <= 97:
                front = ANSI[code - 30 if code < 40 else code - 82]
            elif 40 <= code <= 47 or 100 <= code <= 107:
                back = ANSI[code - 40 if code < 50 else code - 92]
            elif code == 39:
                front = None
            elif code == 49:
                back = None
            at += 1
        self.style = (front, back, flags)


class Terminal:
    """A program in a terminal. `play` types into it and waits for what it shows."""

    def __init__(self, command, cwd, env, cols, rows):
        self.pid, self.fd = pty.fork()
        if self.pid == 0:
            os.chdir(cwd)
            time.sleep(0.2)  # Until the size below is set.
            os.execve(command[0], command, env)
        fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
        self.decoder = codecs.getincrementaldecoder("utf-8")("replace")
        self.screen = Screen(cols, rows, lambda data: os.write(self.fd, data))

    def wait(self, seconds, text=None):
        """Reads for so long, or until the text is there. False when it never came."""
        end = time.time() + seconds
        while time.time() < end:
            if select.select([self.fd], [], [], 0.05)[0]:
                try:
                    self.screen.feed(self.decoder.decode(os.read(self.fd, 65536)))
                except OSError:
                    return False
            if text and text in self.screen.text():
                return True
        return text is None

    def play(self, steps):
        """A step is a number of seconds, "@text" to wait for, or what is typed. Returns what was not shown."""
        for step in steps:
            if isinstance(step, (int, float)):
                self.wait(step)
            elif step.startswith("@"):
                if not self.wait(30, step[1:]):
                    return step[1:]
                self.wait(0.4)
            elif step.startswith("\x1b") or len(step) <= 2:
                os.write(self.fd, step.encode())
                self.wait(0.3)
            else:
                # Typed and sent apart, or it counts as pasted text.
                os.write(self.fd, step.rstrip("\r").encode())
                self.wait(0.5)
                if step.endswith("\r"):
                    os.write(self.fd, b"\r")
                    self.wait(0.3)
        return None

    def close(self):
        """Leaves as a person would, so that Gambit ends what it has started."""
        try:
            for key in (b"\x1b", b"\x03", b"\x03"):
                os.write(self.fd, key)
                self.wait(0.3)
            self.wait(1)
            os.kill(self.pid, signal.SIGKILL)
        except OSError:
            pass
        os.waitpid(self.pid, 0)
        os.close(self.fd)


CELL_W, CELL_H, EDGE_X, EDGE_Y = 12, 26, 15, 14
# Parts of a cell in eighths: left, top, right, bottom.
BLOCKS = {"█": (0, 0, 8, 8), "▀": (0, 0, 8, 4), "▌": (0, 0, 4, 8), "▐": (4, 0, 8, 8), "▔": (0, 0, 8, 1), "▕": (7, 0, 8, 8)}
BLOCKS |= {chr(0x2580 + n): (0, 8 - n, 8, 8) for n in range(1, 8)}
BLOCKS |= {chr(0x2590 - n): (0, 0, n, 8) for n in range(1, 8)}
QUARTERS = {"▖": "c", "▗": "d", "▘": "a", "▙": "acd", "▚": "ad", "▛": "abc", "▜": "abd", "▝": "b", "▞": "bc", "▟": "bcd"}
# Which ways a line goes from the middle of its cell: up, right, down, left.
LINES = {"│": "ud", "┃": "UD", "─": "rl", "━": "RL", "╭": "rd", "╮": "ld", "╰": "ur", "╯": "ul", "┌": "rd", "┐": "ld", "└": "ur", "┘": "ul", "├": "urd", "┤": "uld", "┬": "rdl", "┴": "url", "┼": "urdl", "╵": "u", "╷": "d", "╴": "l", "╶": "r"}


class Painter:
    def __init__(self, fonts, fallback):
        """`fonts` are the files of the plain and the bold one, `fallback` has what they do not."""
        self.fonts = [ImageFont.truetype(path, 20.48) for path in fonts]
        self.fallback = ImageFont.truetype(fallback, 17)
        self.missing = [bytes(font.getmask("\U0010fffe")) for font in self.fonts]
        self.known = {}

    def font_for(self, char, bold):
        if (char, bold) not in self.known:
            font = self.fonts[bold]
            self.known[char, bold] = self.fallback if bytes(font.getmask(char)) == self.missing[bold] else font
        return self.known[char, bold]

    def draw(self, cells):
        backs = {}
        for row in cells:
            for _, (_, back, _) in row:
                if back is not None:
                    backs[back] = backs.get(back, 0) + 1
        base = max(backs, key=backs.get) if backs else 0x0A0A0A
        size = (len(cells[0]) * CELL_W + 2 * EDGE_X, len(cells) * CELL_H + 2 * EDGE_Y)
        image = Image.new("RGB", size, rgb(base))
        pen = ImageDraw.Draw(image)
        for y, row in enumerate(cells):
            for x, (char, style) in enumerate(row):
                self.cell(pen, EDGE_X + x * CELL_W, EDGE_Y + y * CELL_H, char, style, base)
        return image

    def cell(self, pen, x, y, char, style, base):
        front, back, flags = style
        front, back = 0xE4E4E4 if front is None else front, base if back is None else back
        if flags & INVERSE:
            front, back = back, front

        def fill(left, top, right, bottom, color=front):
            if right > left and bottom > top:
                pen.rectangle((x + left, y + top, x + right - 1, y + bottom - 1), fill=rgb(color))

        if back != base:
            fill(0, 0, CELL_W, CELL_H, back)
        if flags & DIM:
            front = mix(front, back, 0.62)
        if char in BLOCKS:
            left, top, right, bottom = BLOCKS[char]
            fill(round(left * CELL_W / 8), round(top * CELL_H / 8), round(right * CELL_W / 8), round(bottom * CELL_H / 8), front)
        elif char in QUARTERS:
            for part in QUARTERS[char]:
                left, top = (0 if part in "ac" else CELL_W // 2), (0 if part in "ab" else CELL_H // 2)
                fill(left, top, left + CELL_W // 2, top + CELL_H // 2, front)
        elif char in LINES:
            for way in LINES[char]:
                wide = 2 if way.isupper() else 1
                left, right, top, bottom = CELL_W // 2 - wide, CELL_W // 2 + wide, CELL_H // 2 - wide, CELL_H // 2 + wide
                fill(*{"u": (left, 0, right, bottom), "d": (left, top, right, CELL_H), "l": (0, top, right, bottom), "r": (left, top, CELL_W, bottom)}[way.lower()], front)
        elif 0x2800 < ord(char or " ") <= 0x28FF:
            # Braille, which Gambit draws pictures with: eight dots in two columns.
            for bit, (column, line) in enumerate([(0, 0), (0, 1), (0, 2), (1, 0), (1, 1), (1, 2), (0, 3), (1, 3)]):
                if ord(char) - 0x2800 & 1 << bit:
                    fill(2 + 6 * column, 3 + 6 * line, 4 + 6 * column, 5 + 6 * line, front)
        elif char.strip():
            font = self.font_for(char, flags & BOLD)
            # By the baseline, so that characters of both fonts stand on one line.
            pen.text((x + (CELL_W / 2 if font is self.fallback else 0), y + 19), char, font=font, fill=rgb(front), anchor="ms" if font is self.fallback else "ls")
        if flags & UNDERLINE:
            fill(0, CELL_H - 4, CELL_W, CELL_H - 3, front)
        if flags & STRIKE:
            fill(0, CELL_H // 2, CELL_W, CELL_H // 2 + 1, front)


def rgb(color):
    return color >> 16 & 255, color >> 8 & 255, color & 255


def mix(front, back, part):
    return sum(round(a * part + b * (1 - part)) << shift for a, b, shift in zip(rgb(front), rgb(back), (16, 8, 0)))
