"""Tests for the story web behind the Graph view (novelkit.graph)."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import graph  # noqa: E402
from novelkit.book import Book  # noqa: E402
from novelkit.model import Story  # noqa: E402
from novelkit.viewer import bible_data  # noqa: E402

DEMO = HERE / "fixtures" / "demo"


def build():
    book = Book(DEMO)
    return graph.graph_data(book, Story(book))


def find(g, a, b, k):
    ids = [n["id"] for n in g["nodes"]]
    ia, ib = ids.index(a), ids.index(b)
    for e in g["edges"]:
        if e["k"] == k and {e["s"], e["t"]} == {ia, ib}:
            return e
    return None


class GraphTests(unittest.TestCase):
    def test_every_kind_of_node_is_there(self):
        g = build()
        by = {n["id"]: n for n in g["nodes"]}
        self.assertEqual(by["e:lin-feng"]["group"], "character")
        self.assertEqual(by["e:azure-peak"]["group"], "place")
        self.assertEqual(by["e:jade-pendant"]["group"], "thing")
        self.assertEqual(by["t:sword-oath"]["ch"], 2)
        self.assertEqual(by["s:wu-identity"]["group"], "secret")
        self.assertEqual(by["a:grove"]["ch"], 3)
        self.assertEqual(by["c:3"]["group"], "chapter")
        self.assertEqual(g["chunk"], 1)

    def test_relationship_edge_has_its_kind_as_label(self):
        e = find(build(), "e:lin-feng", "e:old-wu", "rel")
        self.assertEqual(e["ch"], 2)
        self.assertEqual(e["vals"], [[2, "disciple and master"]])

    def test_locations_are_intervals(self):
        g = build()
        self.assertEqual(find(g, "e:lin-feng", "e:lin-village", "loc")["iv"], [[0, 2]])
        self.assertEqual(find(g, "e:lin-feng", "e:azure-peak", "loc")["iv"], [[2, None]])

    def test_secret_knowers_and_threads(self):
        g = build()
        self.assertEqual(find(g, "s:wu-identity", "e:lin-feng", "secret")["ch"], 3)
        self.assertEqual(find(g, "t:sword-oath", "e:old-wu", "thread")["ch"], 2)
        e = find(g, "t:pendant-secret", "c:4", "thread")
        self.assertEqual(e["vals"], [[4, "closed (paid)"]])

    def test_appearances_and_co_appearance_weights(self):
        g = build()
        self.assertEqual(find(g, "e:lin-feng", "c:2", "appears")["pov"], [2])
        self.assertEqual(find(g, "e:lin-feng", "e:old-wu", "co")["chs"], [1, 2, 3])
        self.assertEqual(find(g, "e:lin-feng", "e:mei-ling", "co")["chs"], [3, 4])

    def test_arc_links_cast_and_who_carries_it(self):
        g = build()
        self.assertIsNotNone(find(g, "a:gate", "c:2", "arc"))
        self.assertIsNotNone(find(g, "a:grove", "e:old-wu", "arc"))  # not in the cast, but appears in ch 3

    def test_big_books_group_chapters_and_cap_co_appearance(self):
        with mock.patch.object(graph, "CHAPTER_NODES", 2), mock.patch.object(graph, "CHUNK", 2), \
                mock.patch.object(graph, "MAX_CO", 1):
            g = build()
        chap = [n for n in g["nodes"] if n["group"] == "chapter"]
        self.assertEqual([(n["id"], n["span"]) for n in chap], [("c:1", [1, 2]), ("c:3", [3, 4])])
        self.assertEqual(find(g, "e:lin-feng", "c:1", "appears")["chs"], [1, 2])
        co = [e for e in g["edges"] if e["k"] == "co"]
        self.assertEqual(len(co), 1)
        self.assertEqual(co[0]["chs"], [1, 2, 3])

    def test_edges_point_at_real_nodes_and_bible_data_has_the_graph(self):
        g = bible_data(Book(DEMO))["graph"]
        n = len(g["nodes"])
        self.assertTrue(all(0 <= e["s"] < n and 0 <= e["t"] < n and e["s"] != e["t"] for e in g["edges"]))
        self.assertEqual(len({n["id"] for n in g["nodes"]}), n)


if __name__ == "__main__":
    unittest.main()
