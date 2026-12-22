#!/usr/bin/env python3
"""Reject unowned targets before the generation integration suite sends HTTP."""
from verify_test_database_target import main


if __name__ == '__main__':
    main('Study-plan integration', permit_hosted_ci_flag=False)
