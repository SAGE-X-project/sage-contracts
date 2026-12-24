//go:build ignore

// Command gen writes ed25519-strict.json: Ed25519 signatures over 32-byte
// messages, each with the verdict of the reference verifier (package crypto of
// github.com/sage-x-project/sage/core). Run it inside a checkout of that
// module: go run ed25519-strict-gen.go > ed25519-strict.json
package main

import (
	"crypto/sha256"
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math/big"

	"filippo.io/edwards25519"
	"github.com/sage-x-project/sage/core/crypto"
)

type C struct {
	Class, K, R, S, D string
	Want              bool
}

var out []C
var bigL, _ = new(big.Int).SetString("7237005577332262213973186563042994240857116359379907606001950938285454250989", 10)

func oracle(k, sig, d []byte) bool {
	p, err := crypto.ParsePublicKey(crypto.AlgEd25519, k)
	if err != nil {
		return false
	}
	s, err := crypto.ParseSignature(crypto.AlgEd25519, sig)
	if err != nil {
		return false
	}
	return crypto.Verify(p, s, d) == nil
}
func add(class string, k, r, s, d []byte) bool {
	h := func(b []byte) string { return "0x" + hex.EncodeToString(b) }
	w := oracle(k, append(append([]byte{}, r...), s...), d)
	out = append(out, C{class, h(k), h(r), h(s), h(d), w})
	return w
}
func uni(s string) *edwards25519.Scalar {
	h := sha512.Sum512([]byte(s))
	x, _ := new(edwards25519.Scalar).SetUniformBytes(h[:])
	return x
}
func small(n int64) *edwards25519.Scalar { return fromBig(big.NewInt(n)) }
func fromBig(n *big.Int) *edwards25519.Scalar {
	b := make([]byte, 32)
	new(big.Int).Mod(n, bigL).FillBytes(b)
	for i, j := 0, 31; i < j; i, j = i+1, j-1 {
		b[i], b[j] = b[j], b[i]
	}
	s, err := new(edwards25519.Scalar).SetCanonicalBytes(b)
	if err != nil {
		panic(err)
	}
	return s
}
func hk(R, A, d []byte) *edwards25519.Scalar {
	h := sha512.Sum512(append(append(append([]byte{}, R...), A...), d...))
	k, _ := new(edwards25519.Scalar).SetUniformBytes(h[:])
	return k
}
func base(s *edwards25519.Scalar) *edwards25519.Point {
	return new(edwards25519.Point).ScalarBaseMult(s)
}
func plus(a, b *edwards25519.Point) *edwards25519.Point { return new(edwards25519.Point).Add(a, b) }
func dig(s string) []byte                               { d := sha256.Sum256([]byte(s)); return d[:] }
func le(n *big.Int) []byte {
	b := make([]byte, 32)
	n.FillBytes(b)
	for i, j := 0, 31; i < j; i, j = i+1, j-1 {
		b[i], b[j] = b[j], b[i]
	}
	return b
}
func flip(b []byte, bit int) []byte {
	c := append([]byte{}, b...)
	c[bit/8] ^= 1 << (bit % 8)
	return c
}

// sign with scalar a and public point A; Rt is added to R
func sign(a, r *edwards25519.Scalar, A []byte, Rt *edwards25519.Point, d []byte) (R, S []byte) {
	P := base(r)
	if Rt != nil {
		P = plus(P, Rt)
	}
	R = P.Bytes()
	S = new(edwards25519.Scalar).MultiplyAdd(hk(R, A, d), a, r).Bytes()
	return
}

// loopBranch names the first special case that the verifier's main loop meets,
// for the key c*B: the accumulator equals the table entry to add, or it is
// neutral when an entry is added. The loop reads s and k two bits at a time;
// its accumulator and its table entries are multiples of B.
func loopBranch(c int64, s, k *big.Int) string {
	acc, started := new(big.Int), false
	for i := 126; i >= 0; i-- {
		window := func(n *big.Int) int64 { return int64(n.Bit(2*i) + 2*n.Bit(2*i+1)) }
		acc.Mod(acc.Lsh(acc, 2), bigL)
		ws, wk := window(s), window(k)
		if ws == 0 && wk == 0 {
			continue
		}
		entry := new(big.Int).Mod(big.NewInt(ws-c*wk), bigL)
		if started && acc.Sign() == 0 {
			return "loop-through-neutral"
		}
		if started && acc.Cmp(entry) == 0 {
			return "loop-doubling"
		}
		acc.Mod(acc.Add(acc, entry), bigL)
		started = true
	}
	return ""
}
func fromLE(b []byte) *big.Int {
	c := make([]byte, len(b))
	for i := range b {
		c[len(b)-1-i] = b[i]
	}
	return new(big.Int).SetBytes(c)
}

func gcd(a, b int64) int64 {
	if a < 0 {
		a = -a
	}
	for b != 0 {
		a, b = b, a%b
	}
	return a
}

func main() {
	tb, _ := hex.DecodeString("c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a")
	T8, _ := new(edwards25519.Point).SetBytes(tb)
	tors := []*edwards25519.Point{edwards25519.NewIdentityPoint()}
	for i := 1; i < 8; i++ {
		tors = append(tors, plus(tors[i-1], T8))
	}
	p := new(big.Int).Sub(new(big.Int).Lsh(big.NewInt(1), 255), big.NewInt(19))
	for i := 0; i < 24; i++ {
		a, r, d := uni(fmt.Sprint("a", i)), uni(fmt.Sprint("r", i)), dig(fmt.Sprint("d", i))
		A := base(a).Bytes()
		R, S := sign(a, r, A, nil, d)
		add("honest", A, R, S, d)
		add("flip-digest", A, R, S, flip(d, (i*37)%256))
		add("flip-R", A, flip(R, (i*41)%256), S, d)
		add("flip-S", A, R, flip(S, (i*43)%256), d)
		add("flip-A", flip(A, (i*47)%256), R, S, d)
		sb := append([]byte{}, S...)
		for x, y := 0, 31; x < y; x, y = x+1, y-1 {
			sb[x], sb[y] = sb[y], sb[x]
		}
		add("S+L", A, R, le(new(big.Int).Add(new(big.Int).SetBytes(sb), bigL)), d)
		R2, S2 := sign(a, r, A, tors[1+i%7], d)
		add("R-plus-torsion", A, R2, S2, d)
		M := plus(base(a), tors[1+i%7]).Bytes()
		R3, S3 := sign(a, r, M, nil, d)
		add("mixed-order-key", M, R3, S3, d)
	}
	// S = 0 and forged R = -[k]A cannot be built without solving k(R); use small-order keys, which can
	for i, T := range tors {
		encs := [][]byte{T.Bytes()}
		y := T.Bytes()
		sgn := y[31] & 0x80
		y[31] &= 0x7f
		for x, z := 0, 31; x < z; x, z = x+1, z-1 {
			y[x], y[z] = y[z], y[x]
		}
		Y := new(big.Int).SetBytes(y)
		if Y.Cmp(big.NewInt(19)) < 0 {
			n := le(new(big.Int).Add(Y, p))
			n[31] |= sgn
			encs = append(encs, n)
		}
		if i == 0 || i == 4 {
			encs = append(encs, flip(T.Bytes(), 255))
		}
		for e, K := range encs {
			for _, r := range []*edwards25519.Scalar{uni("sr"), small(0)} {
				found := 0
				for j := 0; j < 400 && found < 2; j++ {
					d := dig(fmt.Sprint("so", i, e, j))
					R := plus(base(r), tors[j%8]).Bytes()
					// passes the raw equation R == [S]B - [k]A ?
					kA := new(edwards25519.Point).ScalarMult(hk(R, K, d), T)
					if string(new(edwards25519.Point).Subtract(base(r), kA).Bytes()) == string(R) {
						add("small-order-key-valid-equation", K, R, r.Bytes(), d)
						found++
					}
				}
			}
		}
	}
	// keys c*B + T: the verifier contract refuses the ones its addition table cannot
	// represent (class "unsupported-key"); it must agree on all the others.
	unsupported := map[string]bool{}
	for _, f := range [][2]int64{{1, 1}, {2, 1}, {3, 1}, {1, 2}, {3, 2}, {1, 3}, {2, 3}} {
		for _, sign := range []int64{1, -1} {
			unsupported[fmt.Sprint(sign*f[0], "/", f[1], "+", 0)] = true
			if f[1] != 3 && f != [2]int64{2, 1} && f != [2]int64{3, 1} {
				unsupported[fmt.Sprint(sign*f[0], "/", f[1], "+", 4)] = true
			}
		}
	}
	for den := int64(1); den <= 4; den++ {
		for num := int64(-5); num <= 5; num++ {
			if num == 0 || gcd(num, den) != 1 {
				continue
			}
			inv := new(big.Int).ModInverse(big.NewInt(den), bigL)
			a := fromBig(new(big.Int).Mul(big.NewInt(num), inv))
			torsion := []int{0, 4}
			if num >= -3 && num <= 3 && den <= 3 {
				torsion = []int{0, 2, 3, 4}
			}
			for _, t := range torsion {
				name := fmt.Sprint(num, "/", den, "+", t)
				A := plus(base(a), tors[t]).Bytes()
				found := 0
				for j := 0; found < 1; j++ {
					d := dig(fmt.Sprint("wk", name, j))
					R, S := sign(a, uni(fmt.Sprint("wr", name, j)), A, nil, d)
					if !oracle(A, append(append([]byte{}, R...), S...), d) {
						continue
					}
					found++
					class := "small-multiple-key"
					if unsupported[name] {
						class = "unsupported-key"
					}
					add(class, A, R, S, d)
				}
			}
		}
	}
	// valid signatures that meet the special cases of the main loop
	seen := map[string]int{}
	for j := 0; seen["loop-through-neutral"] < 8 || seen["loop-doubling"] < 8; j++ {
		c := int64(4 + j%9)
		if j%2 == 1 {
			c = -c
		}
		a, d := small(c), dig(fmt.Sprint("ld", j))
		A := base(a).Bytes()
		R, S := sign(a, uni(fmt.Sprint("lr", j)), A, nil, d)
		class := loopBranch(c, fromLE(S), fromLE(hk(R, A, d).Bytes()))
		if class != "" && seen[class] < 8 {
			seen[class]++
			add(class, A, R, S, d)
		}
	}
	// keys with a component of order 8. The equation fixes the torsion part of R to -k*T8; the library's own
	// Verify computes (L-k)*T8 instead. With r = 0 the point R itself has a small order.
	for j := 0; j < 8; j++ {
		for _, r := range []*edwards25519.Scalar{uni(fmt.Sprint("tr", j)), small(0)} {
			a := uni(fmt.Sprint("ta", j))
			A := plus(base(a), T8).Bytes()
			for i, valid, library := 0, false, false; !valid || !library; i++ {
				d := dig(fmt.Sprint("td", j, i))
				R, S := sign(a, r, A, tors[j], d)
				k := new(big.Int).Mod(fromLE(hk(R, A, d).Bytes()), big.NewInt(8)).Int64()
				if (int64(j)+k)%8 == 0 && !valid {
					valid = true
					add("torsion-in-R", A, R, S, d)
				}
				if (int64(j)+k)%8 == new(big.Int).Mod(bigL, big.NewInt(8)).Int64() && !library {
					library = true
					add("R-of-library-verify", A, R, S, d)
				}
			}
		}
	}
	// other encodings of a small-order R for which the equation holds
	for i, T := range tors {
		y := T.Bytes()
		sgn := y[31] & 0x80
		y[31] &= 0x7f
		var encs [][]byte
		if Y := fromLE(y); Y.Cmp(big.NewInt(19)) < 0 {
			n := le(new(big.Int).Add(Y, p))
			encs = append(encs, append(append([]byte{}, n[:31]...), n[31]|sgn), append(append([]byte{}, n[:31]...), n[31]|sgn^0x80))
		}
		if i == 0 || i == 4 {
			encs = append(encs, flip(T.Bytes(), 255))
		}
		a := uni(fmt.Sprint("ea", i))
		A := plus(base(a), T8).Bytes()
		for e, R := range encs {
			for j := 0; ; j++ {
				d := dig(fmt.Sprint("ed", i, e, j))
				k := hk(R, A, d)
				if (new(big.Int).Mod(fromLE(k.Bytes()), big.NewInt(8)).Int64()+int64(i))%8 == 0 {
					add("R-other-encoding", A, R, new(edwards25519.Scalar).Multiply(k, a).Bytes(), d)
					break
				}
			}
		}
	}
	// values of S at and around the limits
	{
		a, d := uni("sa"), dig("sd")
		A := base(a).Bytes()
		R, _ := sign(a, uni("sr"), A, nil, d)
		one := big.NewInt(1)
		for _, S := range []*big.Int{
			new(big.Int).Sub(bigL, one), bigL, new(big.Int).Add(bigL, one),
			new(big.Int).Lsh(one, 255), new(big.Int).Sub(new(big.Int).Lsh(one, 256), one),
		} {
			add("S-limit", A, R, le(S), d)
		}
	}
	// [S]B - [k]A = neutral, with R set to what a naive conversion of the neutral element yields
	p3 := func(x int64) *big.Int { return new(big.Int).Mod(big.NewInt(x), p) }
	naive := le(new(big.Int).Mod(new(big.Int).Mul(p3(-486665), new(big.Int).ModInverse(p3(-486659), p)), p))
	for i := 0; i < 4; i++ {
		a, d := uni(fmt.Sprint("n", i)), dig(fmt.Sprint("nd", i))
		A := base(a).Bytes()
		add("neutral-result-forged-R", A, naive, new(edwards25519.Scalar).Multiply(hk(naive, A, d), a).Bytes(), d)
	}
	// S = 0 with a normal key: r = -k a needs k(R); choose S=0 and R arbitrary (must fail), and R = identity with S = k a (r = 0)
	for i := 0; i < 8; i++ {
		a, d := uni(fmt.Sprint("z", i)), dig(fmt.Sprint("zd", i))
		A := base(a).Bytes()
		add("S-zero", A, base(uni("q")).Bytes(), make([]byte, 32), d)
		R, S := sign(a, small(0), A, nil, d)
		add("neutral-R", A, R, S, d)
		RN := le(new(big.Int).Add(p, big.NewInt(1)))
		SN := new(edwards25519.Scalar).Multiply(hk(RN, A, d), a).Bytes()
		add("R-noncanonical", A, RN, SN, d)
	}
	for i := int64(0); i < 19; i++ {
		d := dig(fmt.Sprint("nc", i))
		add("A-noncanonical", le(new(big.Int).Add(p, big.NewInt(i))), base(uni("x")).Bytes(), uni("x").Bytes(), d)
		add("A-noncanonical", flip(le(new(big.Int).Add(p, big.NewInt(i))), 255), base(uni("x")).Bytes(), uni("x").Bytes(), d)
	}
	fmt.Println("{")
	fmt.Println(`  "reference": "github.com/sage-x-project/sage core/crypto at 12e388c",`)
	fmt.Println(`  "columns": ["class", "publicKey", "r", "s", "message", "valid"],`)
	fmt.Println(`  "cases": [`)
	for i, c := range out {
		b, err := json.Marshal([]any{c.Class, c.K, c.R, c.S, c.D, c.Want})
		if err != nil {
			panic(err)
		}
		sep := ","
		if i == len(out)-1 {
			sep = ""
		}
		fmt.Printf("    %s%s\n", b, sep)
	}
	fmt.Println("  ]\n}")
}
