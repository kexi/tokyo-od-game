#include "StreetChains.hpp"
#include "City.hpp"

namespace tokyo {
vector<Chain> chains(const Graph& graph, const std::function<bool(const Road&)>& street,
                     const std::function<bool(const Road&, const Road&)>& same) {
    vector<Chain> out;
    vector<char> taken(graph.roads.size(), 0);
    const auto onward = [&](int node, int road) {
        const auto& n = graph.nodes[node];
        if (n.out.size() != 2)
            return -1;
        const int next = n.out[0].edge == road ? n.out[1].edge : n.out[0].edge;
        const bool joins = next != road && !taken[next] && street(graph.roads[next]) &&
                           same(graph.roads[road], graph.roads[next]);
        return joins ? next : -1;
    };
    const auto across = [&](int road, int node) {
        const auto& r = graph.roads[road];
        return r.from == node ? r.to : r.from;
    };
    for (int start = 0; start < int(graph.roads.size()); ++start) {
        if (taken[start] || !street(graph.roads[start]))
            continue;
        int road = start, node = graph.roads[start].from;
        for (size_t guard = 0; guard < graph.roads.size(); ++guard) {
            const int next = onward(node, road);
            if (next < 0 || next == start)
                break;
            node = across(next, node);
            road = next;
        }
        Chain chain;
        chain.first = node;
        chain.nodes.push_back(node);
        chain.points.push_back(graph.nodes[node].p);
        chain.at.push_back(0);
        while (road >= 0) {
            taken[road] = 1;
            chain.roads.push_back(road);
            node = across(road, node);
            const auto p = graph.nodes[node].p;
            chain.nodes.push_back(node);
            chain.at.push_back(chain.at.back() + distance(chain.points.back(), p));
            chain.points.push_back(p);
            road = onward(node, road);
        }
        chain.last = node;
        if (chain.length() > .5f)
            out.push_back(std::move(chain));
    }
    return out;
}
} // namespace tokyo
