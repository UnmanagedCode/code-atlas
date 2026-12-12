use std::fmt::{self, Display};
use crate::util;

pub const LIMIT: u32 = 10;
static COUNTER: u32 = 0;
type Id = u32;

macro_rules! twice {
    ($x:expr) => { $x * 2 };
}

/// A store.
#[derive(Debug, Clone)]
// between
#[allow(dead_code)]
pub struct Store {
    pub name: String,
    count: u32,
}

pub enum Color { Red, Green }
union Bits { i: u32, f: f32 }

pub trait Repo: Clone + Display {
    fn get(&self, id: u32) -> u32;
    fn put(&mut self) { self.get(1); }
}

impl Store {
    pub fn new() -> Self { Store { name: String::new(), count: 0 } }
    pub(crate) fn get(&self, id: u32) -> u32 {
        let text = "line one
  line two";
        println!("{}", text);
        self.helper(id) + util::run(id) + twice!(1) + Vec::<u32>::new().len() as u32
    }
    fn helper(&self, x: u32) -> u32 { x }
}

impl Display for Store {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { write!(f, "x") }
}

impl Debug for Store {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { Ok(()) }
}

impl<T> Repo for Vec<T> {
    fn get(&self, id: u32) -> u32 { id }
}

mod tests {
    use super::*;
    pub fn check() { assert_eq!(1, 1); }
}

fn free(x: u32) -> u32 { fn inner() {} x }
