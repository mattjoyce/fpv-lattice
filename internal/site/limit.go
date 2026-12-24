package site

import (
	"net/netip"
	"sync"
	"time"
)

// A visitor may send burst runs at once, and one more each every. A run takes longer than that to fly, so this leaves room for a
// few pilots at one address.
const (
	burst     = 20
	every     = 10 * time.Second
	forgetAt  = 10_000 // visitors remembered before those with their full burst back are dropped
	homeBits6 = 64     // an IPv6 home has at least this prefix to itself
)

// limiter counts each visitor's runs. Per visitor it keeps when their full burst will be back.
type limiter struct {
	mu   sync.Mutex
	now  func() time.Time
	full map[string]time.Time
}

func newLimiter() *limiter { return &limiter{now: time.Now, full: map[string]time.Time{}} }

// allow takes one run from the visitor's allowance, or reports that none is left.
func (l *limiter) allow(visitor string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if len(l.full) >= forgetAt {
		for who, at := range l.full {
			if !at.After(now) {
				delete(l.full, who)
			}
		}
	}
	at := l.full[visitor]
	if at.Before(now) {
		at = now
	}
	if at = at.Add(every); at.Sub(now) > burst*every {
		return false
	}
	l.full[visitor] = at
	return true
}

// visitor is who an address belongs to: itself for IPv4, its home's prefix for IPv6.
func visitor(address string) string {
	ip, err := netip.ParseAddr(address)
	if err != nil {
		return address
	}
	if ip = ip.Unmap(); ip.Is6() {
		if home, err := ip.WithZone("").Prefix(homeBits6); err == nil {
			return home.String()
		}
	}
	return ip.String()
}
