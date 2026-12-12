<?php
declare(strict_types=1);

namespace Acme\Billing;

use Acme\Util\Helper;
use Acme\Other as Alias;
require_once 'vendor/autoload.php';

trait Loggable { public function log(string $m): void { echo $m; } }

interface Repo extends \Countable, Cloneable { public function save(string $x): void; const MAX = 5; }

abstract class Store extends Base implements Repo, \JsonSerializable
{
    use Loggable;

    public const LIMIT = 10, OTHER = 2;
    public int $count = 0;
    private $a, $b;
    protected static string $name = "x  y";

    public function __construct(private int $id) { parent::__construct(); }

    public function get(int $id): int
    {
        $s = new Helper();
        $this->items->add(1);
        Util::run($id);
        return helper($id) + \strlen("x");
    }

    private function hidden() {}

    public function text(): string
    {
        return <<<EOT
        line one
          line two
        EOT;
    }
}

enum Color: string { case Red = 'r'; case Green = 'g'; public function label(): string { return 'x'; } }

function free(int $a): int { return $a; }
