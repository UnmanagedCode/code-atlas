package billing

import (
	"fmt"
	str "strings"
)

const Limit = 10
const (
	A = 1
	b = 2
)

var Global, other = 1, 2
var (
	counter int
)

type Store struct {
	Name, Other string
	count       int
	Base
	*Logger
}

type Repo interface {
	Get(id int) int
	Put(key string)
	io.Closer
}

type Alias = Store
type ID int
type Stack[T any] struct{ items []T }

func (s *Store) Get(id int) int {
	local := 1
	var v = 2
	const c = 3
	fmt.Println("x  y", local, v, c)
	return s.helper(id)
}

func (s Store) put(key string) {
	text := `line one
  line two`
	str.ToUpper(text)
}

func (s *Stack[T]) Push(x T) { s.items = append(s.items, x) }

func (o *Orphan) Run() {}

func New() *Store { return &Store{} }

func New2() { f := func() { inner() }; f() }
