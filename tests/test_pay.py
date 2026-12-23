from emjobs.pay import pay_of


def test_stated_salaries():
    assert pay_of("Salary: £35,000 - £40,000 per annum") == {"low": 35000, "high": 40000, "unit": "£/an"}
    assert pay_of("Gratification : 1 400 € brut par mois") == {"low": 1400, "high": 1400, "unit": "€/mois"}
    assert pay_of("Rémunération de 45k€ à 50k€ annuel") == {"low": 45000, "high": 50000, "unit": "€/an"}
    assert pay_of("The base pay range is $120,000—$150,000") == {"low": 120000, "high": 150000, "unit": "$/an"}


def test_other_amounts_are_ignored():
    for text in ("We raised €20,000,000 to pay for growth", "Meal vouchers: €9 per day, part of the package",
                 "Revenue of €500 million per year, great pay", "Learning budget of £1,000 per year", "Salaire selon profil"):
        assert pay_of(text) == {}, text
