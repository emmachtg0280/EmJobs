import pytest

from emjobs.classify import classify, maximum_years, minimum_years

PARIS, LONDON = ["Paris, France"], ["London, United Kingdom"]


@pytest.mark.parametrize("title, kind, family", [
    ("Product Manager Intern", "Stage", "Product Management"),
    ("Stage - Product Owner (F/H)", "Stage", "Product Management"),
    ("Product Designer, Internship", "Stage", "Design & UX Research"),
    ("UX Researcher Intern", "Stage", "Design & UX Research"),
    ("Growth Marketing Intern", "Stage", "Growth & Strategy"),
    ("Stage - Strategy & Operations (x/f/m) - mars 2027", "Stage", "Growth & Strategy"),
    ("Stage Assistant(e) Chef de produit", "Stage", "Product Marketing & Chef de produit"),
    ("Product Analyst Intern", "Stage", "Product Ops & Analytics"),
    ("Stage Produit & Partenariats", "Stage", "Produit (autres)"),
    ("Associate Product Manager", "Graduate", "Product Management"),
    ("Graduate Product Designer 2027", "Graduate", "Design & UX Research"),
    ("Junior Product Owner", "Junior", "Product Management"),
    ("VIE - Product Owner", "VIE", "Product Management"),
    # Data généraliste, y compris dans les grands groupes hors tech.
    ("Data Product Owner Intern", "Stage", "Data"),
    ("Stage - Data Analyst (H/F)", "Stage", "Data"),
    ("Data Scientist Internship", "Stage", "Data"),
    ("Junior Data Owner", "Junior", "Data"),
    ("Graduate Data Product Manager 2027", "Graduate", "Data"),
    ("Stagiaire Chef de projet data - Beauty Tech", "Stage", "Data"),
    ("Tech Product Owner Data Insights - Junior", "Junior", "Data"),
    ("Stage Chef de projet digital (H/F)", "Stage", "Product Management"),
    # Ingénieurs et « business data » : acceptés.
    ("Go To Market Intern", "Stage", "Product Marketing & Chef de produit"),
    ("Developer Advocate Intern", "Stage", "Tech accessible"),
    ("Technical Program Manager Intern", "Stage", "Tech accessible"),
    ("Forward Deployed Engineer Intern", "Stage", "Tech accessible"),
    ("Stage Business Data Analyst (H/F)", "Stage", "Data"),
    ("Product Business Analyst Intern", "Stage", "Produit (autres)"),
    ("Product Analytics Intern", "Stage", "Product Ops & Analytics"),
    ("Digital Product Designer Intern", "Stage", "Design & UX Research"),
])
def test_early_career_product_roles_are_kept(title, kind, family):
    match = classify(title, PARIS)
    assert match and (match.kind, match.family) == (kind, family)


@pytest.mark.parametrize("title", [
    "Senior Product Manager",
    "Staff Product Designer",
    "Product Security Engineer Intern",
    "Product Manager Apprentice, Checkout",
    "Account Executive Product - Fraud & Risk",
    "Legal Intern - Product & Compliance",
    "Product Engineer Intern",
    "Growth Client Partner, Scaled Ads (MM - French Market)",
    "Data Quality Specialist - Swedish, AGI Data Services",
    "Go To Market Associate, Dutch Speaking",
    "Account Manager Intern",
    "Partnerships Intern",
    "Business Development & Strategic Partnerships Intern",
    "Business Analyst Graduate",
    "CDD – Business Analyst – Division Horlogerie",
    "Software Engineer Intern",
    "Data Engineer Intern",
    "Machine Learning Engineer Intern (x/f/m)",
    "Software Engineer, New Grad",
    "Software Engineer, Product Infrastructure Intern",
    "Sales Engineer Intern",
    "Software Engineering Manager",
    "Technical Support Engineer",
    "Responsable Data Product Owner",
    "Chief Data Officer",
    "Associate Director Data Governance",
    "Data Manager",
    "Data Entry Clerk Intern",
    "Senior Data Analyst",
    "Data Center Technician Intern",
    "Product Manager Assurance vie",  # « vie » en minuscules n'est pas un VIE
    "Stage - Chargé(e) de Conformité Produits et Services d'Investissement",
    "STAGE - Actuaire Produit H/F",
    "Stage - Assistant Spécialiste Produit – Gestions Actions H/F",
    "ETF and Equities Product Relationship Management",
    "Assistant Analyst Risques de crédit & Product Owner",
    "Talent Acquisition Specialist (Tech & Product)",
])
def test_other_roles_are_excluded(title):
    assert classify(title, PARIS) is None


def test_only_paris_and_london():
    assert classify("Product Manager Intern", ["Berlin, Germany"]) is None
    assert classify("Product Manager Intern", LONDON).cities == ("Londres",)
    assert classify("Product Intern", ["La Défense, France", "London"]).cities == ("Paris", "Londres")


def test_plain_title_uses_the_experience_required():
    assert classify("Product Manager", PARIS, description="1-2 years of experience").kind == "Junior"
    assert classify("Product Manager", PARIS, description="5+ years of product experience") is None
    assert classify("Associate Product Manager", PARIS, description="3+ years of relevant experience") is None
    assert classify("Product Manager", PARIS, description="Great team, Paris office").kind == "À vérifier"
    assert classify("Product Manager", PARIS) is None
    assert classify("Data Science Manager", PARIS, description="Great team") is None


def test_employer_contract_field_marks_internships():
    assert classify("Product Marketing Manager", PARIS, employment="Intern").kind == "Stage"
    # Lever boards file internships under "Apprenticeship / Internship".
    assert classify("Stagiaire product manager F/M", PARIS, employment="Apprenticeship / Internship").kind == "Stage"
    assert classify("Technical Product Manager - Junior", PARIS, employment="Apprenticeship") is None
    assert classify("Product Owner Apprentice", PARIS, employment="Apprenticeship / Internship") is None


def test_minimum_years():
    assert minimum_years("at least 3+ years of relevant product experience") == 3
    assert minimum_years("2-4 ans d'expérience") == 2
    assert minimum_years("founded 10 years ago") is None


def test_one_senior_requirement_rules_out_a_junior_role():
    # « 2 years » for one skill and « 5+ years » as product manager: not a junior role.
    description = "2 years of experience with APIs. 5+ years of product management experience."
    assert classify("Product Manager", PARIS, description=description) is None
    assert maximum_years(description) == 5
    assert classify("Product Manager", PARIS, description="1-2 years of experience").kind == "Junior"


def test_two_years_or_more_is_rejected_except_internships():
    from emjobs.classify import classify
    paris = ["Paris, France"]
    for text in ("3+ years as a Product Manager", "3+ years of experience in product", "2 years of relevant experience", "Vous avez 3 ans d'XP"):
        assert classify("Product Manager", paris, description=text) is None
    assert classify("Product Manager", paris, description="1-3 years of experience").kind == "Junior"
    assert classify("Product Manager Intern", paris, description="3 years of experience").kind == "Stage"


def test_perfume_product_roles_are_rejected_but_tech_ones_stay():
    from emjobs.classify import classify
    paris = ["Paris, France"]
    assert classify("Product Manager - Rabanne Fragrances - CDI", paris) is None
    assert classify("Stage - Data Scientist - Parfums Beauté", paris) is not None


def test_extensive_experience_is_not_a_first_job():
    from emjobs.classify import classify
    assert classify("Growth Manager", ["Paris"], description="You have extensive experience in growth.") is None
